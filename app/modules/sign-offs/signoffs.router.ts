
import { Router } from "express";
import { prisma } from "../../config/database.config";
import { convertDistance } from "../../utils/distance.utils";
import { authenticate, requireRoles } from "../../middleware/auth.middleware";
import {
  asyncHandler,
  ok,
  requiredString,
  routeParam,
} from "../../utils/http";
import { AppError } from "../../errors/app-error";
import { calculateNextDueDate } from "../../services/workflow.service";
import { audit } from "../../services/audit.service";
import { notifyUsers } from "../../services/notification.service";
import { emitInspectionUpdate } from "../../sockets/socket.instance";
import { emitWebhook } from "../../services/webhook.service";

export const signoffsRouter = Router();

signoffsRouter.use(authenticate);

// GET MY SIGN-OFFS
signoffsRouter.get(
  "/mine",
  asyncHandler(async (req, res) => {
    const rows = await prisma.signOff.findMany({
      where: {
        assignedToId: req.auth!.userId,
        inspection: {
          organisationId: req.auth!.organisationId,
        },
      },
      select: {
        id: true,
        status: true,
        comment: true,
        createdAt: true,
        signedAt: true,
        inspection: {
          select: {
            id: true,
            status: true,
            inspectionDate: true,
            highestSeverity: true,
            defectCount: true,
            vehicle: {
              select: {
                registration: true,
                type: true,
              },
            },
            depot: {
              select: {
                name: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    ok(res, rows);
  }),
);

// APPROVE SIGN-OFF
signoffsRouter.post(
  "/:id/approve",
  requireRoles("ADMIN", "FLEET_MANAGER"),
  asyncHandler(async (req, res) => {
    const signoffId = routeParam(req, "id");

    const comment =
      req.body.comment === undefined
        ? null
        : requiredString(req.body.comment, "comment", 2000);

    const signoff = await prisma.signOff.findFirst({
      where: {
        id: signoffId,
        assignedToId: req.auth!.userId,
        status: "PENDING",
        inspection: {
          organisationId: req.auth!.organisationId,
          status: "IN_REVIEW",
        },
      },
      include: {
        inspection: {
          include: {
            organisation: true,
          },
        },
      },
    });

    if (!signoff) {
      throw new AppError(
        "Pending sign-off not found or not assigned to you",
        404,
        "SIGNOFF_NOT_FOUND",
      );
    }

    if (signoff.inspection.submittedById === req.auth!.userId) {
      throw new AppError(
        "You cannot sign off an inspection you submitted",
        403,
        "SELF_SIGNOFF_FORBIDDEN",
      );
    }

    const row = await prisma.$transaction(
      async (tx) => {
        const claim = await tx.signOff.updateMany({
          where: {
            id: signoff.id,
            assignedToId: req.auth!.userId,
            status: "PENDING",
          },
          data: {
            status: "APPROVED",
            actorId: req.auth!.userId,
            comment,
            signedAt: new Date(),
          },
        });

        if (claim.count !== 1) {
          throw new AppError(
            "This sign-off has already been processed",
            409,
            "SIGNOFF_ALREADY_PROCESSED",
          );
        }

        const pending = await tx.signOff.count({
          where: {
            inspectionId: signoff.inspectionId,
            status: "PENDING",
          },
        });

        const rejected = await tx.signOff.count({
          where: {
            inspectionId: signoff.inspectionId,
            status: "REJECTED",
          },
        });

        if (pending === 0 && rejected === 0) {
          const org = signoff.inspection.organisation;

          const due = await calculateNextDueDate(
            signoff.inspection.inspectionDate || new Date(),
            org.inspectionIntervalDays,
            org.timezone,
          );

          const clearance = await tx.inspection.updateMany({
            where: {
              id: signoff.inspectionId,
              organisationId: req.auth!.organisationId,
              status: "IN_REVIEW",
            },
            data: {
              status: "CLEARED",
              clearedAt: new Date(),
              nextDueDate: due,
              version: { increment: 1 },
            },
          });

          if (clearance.count !== 1) {
            throw new AppError(
              "Inspection has already been processed or its status has changed",
              409,
              "INSPECTION_STATE_CHANGED",
            );
          }

          if (signoff.inspection.scheduleId) {
            await tx.inspectionSchedule.updateMany({
              where: {
                id: signoff.inspection.scheduleId,
                organisationId: req.auth!.organisationId,
              },
              data: {
                status: "COMPLETED",
              },
            });
          }

          await tx.vehicle.update({
            where: {
              id: signoff.inspection.vehicleId,
            },
            data: {
              isGrounded: false,
              groundingReason: null,
              groundedAt: null,
              ...(signoff.inspection.odometerValue !== null
                ? {
                    currentOdometer: convertDistance(
                      signoff.inspection.odometerValue,
                      signoff.inspection.odometerUnit || org.distanceUnit,
                      org.distanceUnit,
                    ),
                    odometerUnit: org.distanceUnit,
                  }
                : {}),
            },
          });

          const nextSchedule = await tx.inspectionSchedule.create({
            data: {
              organisationId: signoff.inspection.organisationId,
              vehicleId: signoff.inspection.vehicleId,
              assignedInspectorId:
                signoff.inspection.assignedInspectorId,
              createdById: req.auth!.userId,
              dueDate: due,
            },
          });

          await tx.inspection.create({
            data: {
              organisationId: signoff.inspection.organisationId,
              vehicleId: signoff.inspection.vehicleId,
              depotId: signoff.inspection.depotId,
              assignedInspectorId:
                signoff.inspection.assignedInspectorId,
              scheduleId: nextSchedule.id,
              status: "SCHEDULED",
            },
          });

          await tx.inspectionHistory.create({
            data: {
              inspectionId: signoff.inspectionId,
              actorId: req.auth!.userId,
              action: "INSPECTION_CLEARED",
              fromStatus: "IN_REVIEW",
              toStatus: "CLEARED",
            },
          });
        }

        return tx.inspection.findUnique({
          where: { id: signoff.inspectionId },
          include: { signOffs: true },
        });
      },
      {
        isolationLevel: "Serializable",
      },
    );

    await audit(
      req,
      "SIGN_OFF",
      signoff.id,
      "SIGNOFF_APPROVED",
      undefined,
      { actorId: req.auth!.userId },
    );

    emitInspectionUpdate(
      req.auth!.organisationId,
      signoff.inspectionId,
      {
        inspectionId: signoff.inspectionId,
        status: row?.status,
      },
    );

    if (row?.status === "CLEARED") {
      await emitWebhook(
        req.auth!.organisationId,
        "INSPECTION_STATUS_CHANGED",
        {
          inspectionId: signoff.inspectionId,
          from: "IN_REVIEW",
          to: "CLEARED",
        },
      );
    }

    ok(res, row);
  }),
);

// REJECT SIGN-OFF
signoffsRouter.post(
  "/:id/reject",
  requireRoles("ADMIN", "FLEET_MANAGER"),
  asyncHandler(async (req, res) => {
    const signoffId = routeParam(req, "id");
    const comment = requiredString(req.body.comment, "comment", 2000);

    const signoff = await prisma.signOff.findFirst({
      where: {
        id: signoffId,
        assignedToId: req.auth!.userId,
        status: "PENDING",
        inspection: {
          organisationId: req.auth!.organisationId,
          status: "IN_REVIEW",
        },
      },
      include: {
        inspection: true,
      },
    });

    if (!signoff) {
      throw new AppError(
        "Pending sign-off not found",
        404,
        "SIGNOFF_NOT_FOUND",
      );
    }

    if (signoff.inspection.submittedById === req.auth!.userId) {
      throw new AppError(
        "You cannot sign off an inspection you submitted",
        403,
        "SELF_SIGNOFF_FORBIDDEN",
      );
    }

    const row = await prisma.$transaction(
      async (tx) => {
        const rejection = await tx.signOff.updateMany({
          where: {
            id: signoff.id,
            status: "PENDING",
            assignedToId: req.auth!.userId,
          },
          data: {
            status: "REJECTED",
            actorId: req.auth!.userId,
            comment,
            signedAt: new Date(),
          },
        });

        if (rejection.count !== 1) {
          throw new AppError(
            "This sign-off has already been processed",
            409,
            "SIGNOFF_ALREADY_PROCESSED",
          );
        }

        await tx.signOff.updateMany({
          where: {
            inspectionId: signoff.inspectionId,
            status: "PENDING",
          },
          data: {
            status: "REASSIGNED",
          },
        });

        const inspection = await tx.inspection.updateMany({
          where: {
            id: signoff.inspectionId,
            organisationId: req.auth!.organisationId,
            status: "IN_REVIEW",
          },
          data: {
            status: "DEFECTS_FOUND",
            version: { increment: 1 },
          },
        });

        if (inspection.count !== 1) {
          throw new AppError(
            "Inspection status has already changed",
            409,
            "INSPECTION_STATE_CHANGED",
          );
        }

        await tx.inspectionHistory.create({
          data: {
            inspectionId: signoff.inspectionId,
            actorId: req.auth!.userId,
            action: "SIGNOFF_REJECTED",
            fromStatus: "IN_REVIEW",
            toStatus: "DEFECTS_FOUND",
            reason: comment,
          },
        });

        return tx.inspection.findUnique({
          where: { id: signoff.inspectionId },
        });
      },
      {
        isolationLevel: "Serializable",
      },
    );

    await audit(
      req,
      "SIGN_OFF",
      signoff.id,
      "SIGNOFF_REJECTED",
      undefined,
      { actorId: req.auth!.userId, comment },
    );

    if (signoff.inspection.submittedById) {
      await notifyUsers(
        req.auth!.organisationId,
        [signoff.inspection.submittedById],
        "DEFECTS_FOUND",
        "Inspection sent back",
        `Inspection ${signoff.inspectionId} was rejected: ${comment}`,
        { inspectionId: signoff.inspectionId },
      );
    }

    await emitWebhook(
      req.auth!.organisationId,
      "INSPECTION_STATUS_CHANGED",
      {
        inspectionId: signoff.inspectionId,
        from: "IN_REVIEW",
        to: "DEFECTS_FOUND",
      },
    );

    emitInspectionUpdate(
      req.auth!.organisationId,
      signoff.inspectionId,
      {
        inspectionId: signoff.inspectionId,
        status: "DEFECTS_FOUND",
      },
    );

    ok(res, row);
  }),
);

// REASSIGN SIGN-OFF
signoffsRouter.patch(
  "/:id/reassign",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const signoffId = routeParam(req, "id");

    const assignedToId = requiredString(
      req.body.assignedToId,
      "assignedToId",
      120,
    );

    const result = await prisma.$transaction(
      async (tx) => {
        const current = await tx.signOff.findFirst({
          where: {
            id: signoffId,
            status: "PENDING",
            inspection: {
              organisationId: req.auth!.organisationId,
              status: "IN_REVIEW",
            },
          },
          include: {
            inspection: true,
          },
        });

        if (!current) {
          throw new AppError(
            "Pending sign-off not found",
            404,
            "SIGNOFF_NOT_FOUND",
          );
        }

        const target = await tx.user.findFirst({
          where: {
            id: assignedToId,
            organisationId: req.auth!.organisationId,
            isActive: true,
            role: {
              in: ["ADMIN", "FLEET_MANAGER"],
            },
          },
          select: {
            id: true,
          },
        });

        if (!target) {
          throw new AppError(
            "Eligible sign-off user not found",
            404,
            "USER_NOT_FOUND",
          );
        }

        if (target.id === current.inspection.submittedById) {
          throw new AppError(
            "The submitting inspector cannot be assigned to sign off this inspection",
            409,
            "SELF_SIGNOFF_FORBIDDEN",
          );
        }

        const alreadyAssigned = await tx.signOff.findFirst({
          where: {
            inspectionId: current.inspectionId,
            assignedToId: target.id,
            status: {
              in: ["PENDING", "APPROVED"],
            },
            id: {
              not: current.id,
            },
          },
        });

        if (alreadyAssigned) {
          throw new AppError(
            "This user already has a sign-off assignment for this inspection",
            409,
            "DUPLICATE_SIGNOFF_ACTOR",
          );
        }

        const update = await tx.signOff.updateMany({
          where: {
            id: current.id,
            status: "PENDING",
            assignedToId: current.assignedToId,
          },
          data: {
            assignedToId: target.id,
          },
        });

        if (update.count !== 1) {
          throw new AppError(
            "Sign-off has already been processed or reassigned",
            409,
            "SIGNOFF_ALREADY_PROCESSED",
          );
        }

        return {
          signoffId: current.id,
          assignedToId: target.id,
        };
      },
      {
        isolationLevel: "Serializable",
      },
    );

    await audit(
      req,
      "SIGN_OFF",
      result.signoffId,
      "SIGNOFF_REASSIGNED",
      undefined,
      {
        assignedToId: result.assignedToId,
      },
    );

    ok(res, {
      reassigned: true,
      assignedToId: result.assignedToId,
    });
  }),
);
