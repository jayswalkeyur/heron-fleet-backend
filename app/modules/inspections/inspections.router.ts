import { Router } from "express";
import {
  InspectionStatus,
  DistanceUnit,
  SignOffGroup,
} from "@prisma/client";
import { prisma } from "../../config/database.config";
import { convertDistance } from "../../utils/distance.utils";
import { authenticate, requireRoles } from "../../middleware/auth.middleware";
import {
  asyncHandler,
  ok,
  requiredString,
  expectedVersion,
  routeParam,
} from "../../utils/http";
import { AppError } from "../../errors/app-error";
import { audit } from "../../services/audit.service";
import {
  applyInspectionRules,
  assignSignOffs,
  recordHistory,
  calendarDateInTimezone,
} from "../../services/workflow.service";
import { notifyRoles, notifyUsers } from "../../services/notification.service";
import { emitWebhook } from "../../services/webhook.service";
import { emitInspectionUpdate } from "../../sockets/socket.instance";

export const inspectionsRouter = Router();

inspectionsRouter.use(authenticate);

// ---------------------------------------------------------
// GET ALL INSPECTIONS
// ---------------------------------------------------------

inspectionsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const where: any = {
      organisationId: req.auth!.organisationId,
    };

    if (req.query.status) where.status = String(req.query.status);
    if (req.query.vehicleId) where.vehicleId = String(req.query.vehicleId);
    if (req.query.depotId) where.depotId = String(req.query.depotId);

    if (req.query.inspectorId) {
      where.assignedInspectorId = String(req.query.inspectorId);
    }

    if (req.auth!.role === "INSPECTOR") {
      where.OR = [
        { assignedInspectorId: req.auth!.userId },
        { submittedById: req.auth!.userId },
      ];
    }

    if (req.query.from || req.query.to) {
      where.inspectionDate = {
        ...(req.query.from
          ? { gte: new Date(String(req.query.from)) }
          : {}),
        ...(req.query.to
          ? { lte: new Date(String(req.query.to)) }
          : {}),
      };
    }

    if (req.query.dueFrom || req.query.dueTo) {
      where.nextDueDate = {
        ...(req.query.dueFrom
          ? { gte: new Date(String(req.query.dueFrom)) }
          : {}),
        ...(req.query.dueTo
          ? { lte: new Date(String(req.query.dueTo)) }
          : {}),
      };
    }

    const limit = Math.min(
      Math.max(Number(req.query.limit) || 25, 1),
      100,
    );

    const cursor =
      typeof req.query.cursor === "string"
        ? req.query.cursor
        : undefined;

    const allowedSort = [
      "updatedAt",
      "createdAt",
      "inspectionDate",
      "nextDueDate",
    ];

    const sortBy = allowedSort.includes(String(req.query.sortBy))
      ? String(req.query.sortBy)
      : "updatedAt";

    const sortOrder =
      req.query.sortOrder === "asc" ? "asc" : "desc";

    const rows = await prisma.inspection.findMany({
      where,
      include: {
        vehicle: {
          select: {
            id: true,
            registration: true,
            type: true,
            isGrounded: true,
          },
        },
        depot: {
          select: {
            id: true,
            name: true,
          },
        },
        assignedInspector: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
        reports: {
          select: {
            id: true,
            originalFilename: true,
            processingStatus: true,
            uploadedAt: true,
          },
        },
      },
      orderBy: { [sortBy]: sortOrder } as any,
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit);

    const org = await prisma.organisation.findUniqueOrThrow({
      where: { id: req.auth!.organisationId },
    });

    const today = calendarDateInTimezone(
      new Date(),
      org.timezone,
    );

    const dueSoon = new Date(today);
    dueSoon.setUTCDate(dueSoon.getUTCDate() + 7);

    const enriched = items.map((item) => ({
      ...item,
      dueStatus: !item.nextDueDate
        ? "UNSCHEDULED"
        : item.nextDueDate < today
          ? "OVERDUE"
          : item.nextDueDate <= dueSoon
            ? "DUE_SOON"
            : "LATER",
    }));

    ok(res, {
      items: enriched,
      nextCursor: hasMore
        ? items[items.length - 1]?.id
        : null,
    });
  }),
);

// ---------------------------------------------------------
// CREATE INSPECTION
// ---------------------------------------------------------

inspectionsRouter.post(
  "/",
  requireRoles("ADMIN", "FLEET_MANAGER"),
  asyncHandler(async (req, res) => {
    const vehicle = await prisma.vehicle.findFirst({
      where: {
        id: req.body.vehicleId,
        organisationId: req.auth!.organisationId,
        isActive: true,
      },
    });

    if (!vehicle) {
      throw new AppError(
        "Vehicle not found",
        404,
        "VEHICLE_NOT_FOUND",
      );
    }

    if (req.body.assignedInspectorId) {
      const inspector = await prisma.user.findFirst({
        where: {
          id: req.body.assignedInspectorId,
          organisationId: req.auth!.organisationId,
          role: "INSPECTOR",
          isActive: true,
        },
      });

      if (!inspector) {
        throw new AppError(
          "Inspector not found",
          404,
          "INSPECTOR_NOT_FOUND",
        );
      }
    }

    const row = await prisma.inspection.create({
      data: {
        organisationId: req.auth!.organisationId,
        vehicleId: vehicle.id,
        depotId: vehicle.depotId,
        assignedInspectorId:
          req.body.assignedInspectorId || null,
        status: InspectionStatus.INSPECTED,
      },
    });

    await recordHistory(
      row.id,
      req.auth!.userId,
      "INSPECTION_CREATED",
      undefined,
      row.status,
    );

    await audit(
      req,
      "INSPECTION",
      row.id,
      "INSPECTION_CREATED",
      undefined,
      row,
    );

    ok(res, row, 201);
  }),
);

// ---------------------------------------------------------
// GET INSPECTION DETAILS
// ---------------------------------------------------------

inspectionsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const row = await prisma.inspection.findFirst({
      where: {
        id: routeParam(req, "id"),
        organisationId: req.auth!.organisationId,
      },
      include: {
        vehicle: {
          include: {
            depot: true,
            driver: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
        depot: true,
        assignedInspector: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
        reports: true,
        items: {
          orderBy: {
            sortOrder: "asc",
          },
        },
        defects: true,
        signOffs: {
          include: {
            assignedTo: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                role: true,
              },
            },
            actor: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
              },
            },
          },
        },
        repairs: true,
        history: {
          orderBy: {
            createdAt: "desc",
          },
          include: {
            actor: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
              },
            },
          },
        },
      },
    });

    if (!row) {
      throw new AppError(
        "Inspection not found",
        404,
        "INSPECTION_NOT_FOUND",
      );
    }

    if (
      req.auth!.role === "INSPECTOR" &&
      row.assignedInspectorId !== req.auth!.userId &&
      row.submittedById !== req.auth!.userId
    ) {
      throw new AppError(
        "Forbidden",
        403,
        "FORBIDDEN",
      );
    }

    res.setHeader("ETag", `"${row.version}"`);

    ok(res, row);
  }),
);

// ---------------------------------------------------------
// UPDATE INSPECTION VALUES
// ---------------------------------------------------------

inspectionsRouter.patch(
  "/:id/values",
  requireRoles("INSPECTOR", "ADMIN"),
  asyncHandler(async (req, res) => {
    const before = await prisma.inspection.findFirst({
      where: {
        id: routeParam(req, "id"),
        organisationId: req.auth!.organisationId,
      },
      include: {
        vehicle: true,
      },
    });

    if (!before) {
      throw new AppError(
        "Inspection not found",
        404,
        "INSPECTION_NOT_FOUND",
      );
    }

    if (
      req.auth!.role === "INSPECTOR" &&
      before.assignedInspectorId !== req.auth!.userId
    ) {
      throw new AppError(
        "This inspection is not assigned to you",
        403,
        "NOT_ASSIGNED",
      );
    }

    if (!["INSPECTED", "REPAIRED"].includes(before.status)) {
      throw new AppError(
        "Values can only be corrected before submission or after repair",
        409,
        "INVALID_STATE",
      );
    }

    const version = expectedVersion(req);

    if (version === undefined) {
      throw new AppError(
        "Send the inspection version in If-Match or request body",
        428,
        "VERSION_REQUIRED",
      );
    }

    if (version !== before.version) {
      throw new AppError(
        "Inspection was changed by another user. Reload before editing.",
        409,
        "VERSION_CONFLICT",
      );
    }

    const data: any = {};

    if (req.body.inspectionDate !== undefined) {
      const date = new Date(req.body.inspectionDate);

      if (Number.isNaN(date.getTime())) {
        throw new AppError(
          "Invalid inspectionDate",
          400,
          "VALIDATION_ERROR",
        );
      }

      data.inspectionDate = date;
    }

    if (req.body.inspectorName !== undefined) {
      data.inspectorName = requiredString(
        req.body.inspectorName,
        "inspectorName",
        160,
      );
    }

    if (req.body.defectCount !== undefined) {
      const count = Number(req.body.defectCount);

      if (!Number.isInteger(count) || count < 0) {
        throw new AppError(
          "defectCount must be a non-negative integer",
          400,
          "VALIDATION_ERROR",
        );
      }

      data.defectCount = count;
    }

    if (req.body.highestSeverity !== undefined) {
      if (
        !["NONE", "MINOR", "MAJOR", "CRITICAL"].includes(
          req.body.highestSeverity,
        )
      ) {
        throw new AppError(
          "Invalid highestSeverity",
          400,
          "VALIDATION_ERROR",
        );
      }

      data.highestSeverity = req.body.highestSeverity;
    }

    if (req.body.odometerValue !== undefined) {
      const reading = Number(req.body.odometerValue);

      if (!Number.isFinite(reading) || reading < 0) {
        throw new AppError(
          "odometerValue must be a non-negative number",
          400,
          "VALIDATION_ERROR",
        );
      }

      const unit = (
        req.body.odometerUnit ||
        before.odometerUnit ||
        "KM"
      ) as DistanceUnit;

      if (!["KM", "MILES"].includes(unit)) {
        throw new AppError(
          "Invalid odometerUnit",
          400,
          "VALIDATION_ERROR",
        );
      }

      const org = await prisma.organisation.findUniqueOrThrow({
        where: {
          id: req.auth!.organisationId,
        },
      });

      const converted = convertDistance(
        reading,
        unit,
        org.distanceUnit,
      ).toNumber();

      if (
        before.vehicle.currentOdometer !== null &&
        converted < Number(before.vehicle.currentOdometer)
      ) {
        throw new AppError(
          "Odometer reading cannot be lower than the vehicle current reading",
          400,
          "ODOMETER_DECREASE",
        );
      }

      data.odometerValue = reading;
      data.odometerUnit = unit;
    } else if (req.body.odometerUnit !== undefined) {
      throw new AppError(
        "odometerUnit can only be changed with odometerValue",
        400,
        "VALIDATION_ERROR",
      );
    }

    if (Object.keys(data).length === 0) {
      throw new AppError(
        "No valid inspection values were provided",
        400,
        "EMPTY_UPDATE",
      );
    }

    const claim = await prisma.inspection.updateMany({
      where: {
        id: before.id,
        organisationId: req.auth!.organisationId,
        version,
        status: {
          in: ["INSPECTED", "REPAIRED"],
        },
      },
      data: {
        ...data,
        version: {
          increment: 1,
        },
      },
    });

    if (claim.count !== 1) {
      throw new AppError(
        "Inspection was changed by another user. Reload before editing.",
        409,
        "VERSION_CONFLICT",
      );
    }

    const row = await prisma.inspection.findFirstOrThrow({
      where: {
        id: before.id,
        organisationId: req.auth!.organisationId,
      },
    });

    await audit(
      req,
      "INSPECTION",
      row.id,
      "INSPECTION_VALUES_UPDATED",
      before,
      row,
    );

    emitInspectionUpdate(
      req.auth!.organisationId,
      row.id,
      {
        inspectionId: row.id,
        version: row.version,
        status: row.status,
      },
    );

    ok(res, row);
  }),
);

// ---------------------------------------------------------
// ASSIGN INSPECTOR
// ---------------------------------------------------------

inspectionsRouter.patch(
  "/:id/assign",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const before = await prisma.inspection.findFirst({
      where: {
        id: routeParam(req, "id"),
        organisationId: req.auth!.organisationId,
      },
    });

    if (!before) {
      throw new AppError(
        "Inspection not found",
        404,
        "INSPECTION_NOT_FOUND",
      );
    }

    if (!["SCHEDULED", "INSPECTED"].includes(before.status)) {
      throw new AppError(
        "Only scheduled or inspected work can be reassigned",
        409,
        "INVALID_STATE",
      );
    }

    const inspector = await prisma.user.findFirst({
      where: {
        id: req.body.assignedInspectorId,
        organisationId: req.auth!.organisationId,
        role: "INSPECTOR",
        isActive: true,
      },
    });

    if (!inspector) {
      throw new AppError(
        "Active inspector not found",
        404,
        "INSPECTOR_NOT_FOUND",
      );
    }

    const claim = await prisma.inspection.updateMany({
      where: {
        id: before.id,
        organisationId: req.auth!.organisationId,
        version: before.version,
        status: {
          in: ["SCHEDULED", "INSPECTED"],
        },
      },
      data: {
        assignedInspectorId: inspector.id,
        version: {
          increment: 1,
        },
      },
    });

    if (claim.count !== 1) {
      throw new AppError(
        "Inspection changed while assigning. Reload and try again.",
        409,
        "VERSION_CONFLICT",
      );
    }

    const row = await prisma.inspection.findFirstOrThrow({
      where: {
        id: before.id,
        organisationId: req.auth!.organisationId,
      },
    });

    await audit(
      req,
      "INSPECTION",
      row.id,
      "INSPECTOR_REASSIGNED",
      before,
      row,
    );

    ok(res, row);
  }),
);

// ---------------------------------------------------------
// SUBMIT INSPECTION
// ---------------------------------------------------------

inspectionsRouter.post(
  "/:id/submit",
  requireRoles("INSPECTOR"),
  asyncHandler(async (req, res) => {
    const before = await prisma.inspection.findFirst({
      where: {
        id: routeParam(req, "id"),
        organisationId: req.auth!.organisationId,
      },
      include: {
        vehicle: true,
      },
    });

    if (!before) {
      throw new AppError(
        "Inspection not found",
        404,
        "INSPECTION_NOT_FOUND",
      );
    }

    if (!["INSPECTED", "REPAIRED"].includes(before.status)) {
      throw new AppError(
        "Inspection cannot be submitted from its current state",
        409,
        "INVALID_STATE",
      );
    }

    // Unassigned inspections can still be submitted by an Inspector.
    if (
      before.assignedInspectorId &&
      before.assignedInspectorId !== req.auth!.userId
    ) {
      throw new AppError(
        "This inspection is assigned to another inspector",
        403,
        "NOT_ASSIGNED",
      );
    }

    const version = expectedVersion(req);

    if (version === undefined) {
      throw new AppError(
        "Send the inspection version in If-Match or request body",
        428,
        "VERSION_REQUIRED",
      );
    }

    if (version !== before.version) {
      throw new AppError(
        "Inspection changed. Reload before submitting.",
        409,
        "VERSION_CONFLICT",
      );
    }

    if (
      !before.inspectionDate ||
      before.odometerValue == null ||
      !before.inspectorName
    ) {
      throw new AppError(
        "Inspection date, inspector name and odometer reading are required",
        400,
        "MISSING_INSPECTION_VALUES",
      );
    }

    const org = await prisma.organisation.findUniqueOrThrow({
      where: {
        id: req.auth!.organisationId,
      },
    });

    const odometer = convertDistance(
      before.odometerValue,
      before.odometerUnit || org.distanceUnit,
      org.distanceUnit,
    ).toNumber();

    if (
      before.vehicle.currentOdometer !== null &&
      odometer < Number(before.vehicle.currentOdometer)
    ) {
      throw new AppError(
        "Odometer reading cannot decrease",
        400,
        "ODOMETER_DECREASE",
      );
    }

    const decision = await applyInspectionRules(
      before.id,
      req.auth!.organisationId,
    );

    const namedUserIds: string[] = Array.isArray(
      decision.rule?.namedUserIds,
    )
      ? decision.rule.namedUserIds.filter(
          (id: unknown): id is string =>
            typeof id === "string",
        )
      : [];

    const needed = Math.min(
      Math.max(decision.signOffCount || 1, 1),
      3,
    );

    const group =
      decision.signOffGroup ||
      SignOffGroup.ALL_FLEET_MANAGERS;

    // Check that enough eligible approvers exist before submission.
    if (decision.outcome === "REQUIRE_SIGN_OFF") {
      const eligible =
        group === SignOffGroup.ALL_ADMINS
          ? await prisma.user.count({
              where: {
                organisationId: req.auth!.organisationId,
                role: "ADMIN",
                isActive: true,
                id: {
                  not: req.auth!.userId,
                },
              },
            })
          : group === SignOffGroup.NAMED_USERS
            ? await prisma.user.count({
                where: {
                  organisationId: req.auth!.organisationId,
                  id: {
                    in: namedUserIds,
                    not: req.auth!.userId,
                  },
                  isActive: true,
                },
              })
            : await prisma.user.count({
                where: {
                  organisationId: req.auth!.organisationId,
                  role: "FLEET_MANAGER",
                  isActive: true,
                  id: {
                    not: req.auth!.userId,
                  },
                },
              });

      if (eligible < needed) {
        throw new AppError(
          `Rule requires ${needed} sign-off user(s), but only ${eligible} are available`,
          409,
          "INSUFFICIENT_SIGN_OFF_USERS",
        );
      }
    }

    // AUTO-GROUND outcome.
    if (decision.outcome === "AUTO_GROUND") {
      const updated = await prisma.$transaction(async (tx) => {
        const claim = await tx.inspection.updateMany({
          where: {
            id: before.id,
            organisationId: req.auth!.organisationId,
            version,
            status: {
              in: ["INSPECTED", "REPAIRED"],
            },
          },
          data: {
            status: "DEFECTS_FOUND",
            submittedById: req.auth!.userId,
            submittedAt: new Date(),
            matchedRuleId: decision.rule?.id ?? null,
            priority: decision.priority,
            version: {
              increment: 1,
            },
          },
        });

        if (claim.count !== 1) {
          throw new AppError(
            "Inspection changed while submitting. Reload and try again.",
            409,
            "VERSION_CONFLICT",
          );
        }

        const row = await tx.inspection.findFirstOrThrow({
          where: {
            id: before.id,
            organisationId: req.auth!.organisationId,
          },
        });

        await tx.vehicle.update({
          where: {
            id: before.vehicleId,
          },
          data: {
            isGrounded: true,
            groundingReason:
              decision.rule?.groundingReason ||
              "Inspection rule triggered grounding",
            groundedAt: new Date(),
          },
        });

        await tx.inspectionHistory.create({
          data: {
            inspectionId: row.id,
            actorId: req.auth!.userId,
            action: "AUTO_GROUNDED",
            fromStatus: before.status,
            toStatus: row.status,
          },
        });

        return row;
      });

      await audit(
        req,
        "INSPECTION",
        updated.id,
        "INSPECTION_AUTO_GROUNDED",
        before,
        updated,
      );

      await notifyRoles(
        req.auth!.organisationId,
        ["ADMIN"],
        "VEHICLE_GROUNDED",
        "Vehicle grounded",
        `Vehicle ${before.vehicle.registration} was grounded by an inspection rule.`,
        {
          inspectionId: updated.id,
          vehicleId: before.vehicleId,
        },
      );

      await emitWebhook(
        req.auth!.organisationId,
        "INSPECTION_STATUS_CHANGED",
        {
          inspectionId: updated.id,
          vehicleId: before.vehicleId,
          from: before.status,
          to: "DEFECTS_FOUND",
          grounded: true,
          registration: before.vehicle.registration,
        },
      );

      emitInspectionUpdate(
        req.auth!.organisationId,
        updated.id,
        {
          inspectionId: updated.id,
          status: updated.status,
        },
      );

      return ok(res, updated);
    }

    // REQUIRE SIGN-OFF outcome.
    const updated = await prisma.$transaction(async (tx) => {
      const claim = await tx.inspection.updateMany({
        where: {
          id: before.id,
          organisationId: req.auth!.organisationId,
          version,
          status: {
            in: ["INSPECTED", "REPAIRED"],
          },
        },
        data: {
          status: "IN_REVIEW",
          submittedById: req.auth!.userId,
          submittedAt: new Date(),
          matchedRuleId: decision.rule?.id ?? null,
          priority: decision.priority,
          version: {
            increment: 1,
          },
        },
      });

      if (claim.count !== 1) {
        throw new AppError(
          "Inspection changed while submitting. Reload and try again.",
          409,
          "VERSION_CONFLICT",
        );
      }

      await tx.signOff.deleteMany({
        where: {
          inspectionId: before.id,
        },
      });

      // Sign-offs are created in this same transaction.
      await assignSignOffs(
        before.id,
        req.auth!.organisationId,
        req.auth!.userId,
        needed,
        group,
        namedUserIds,
        tx,
      );

      await tx.inspectionHistory.create({
        data: {
          inspectionId: before.id,
          actorId: req.auth!.userId,
          action: "INSPECTION_SUBMITTED",
          fromStatus: before.status,
          toStatus: InspectionStatus.IN_REVIEW,
        },
      });

      return tx.inspection.findFirstOrThrow({
        where: {
          id: before.id,
          organisationId: req.auth!.organisationId,
        },
        include: {
          signOffs: true,
          matchedRule: true,
        },
      });
    });

   const assignedIds: string[] = updated.signOffs.flatMap(
  (signoff): string[] => {
    if (
      signoff.status === "PENDING" &&
      typeof signoff.assignedToId === "string"
    ) {
      return [signoff.assignedToId];
    }

    return [];
  },
);

    await notifyUsers(
      req.auth!.organisationId,
      assignedIds,
      "SIGN_OFF_REQUEST",
      "Inspection requires sign-off",
      `Inspection ${before.id} is awaiting your review.`,
      {
        inspectionId: before.id,
      },
    );

    await emitWebhook(
      req.auth!.organisationId,
      "INSPECTION_STATUS_CHANGED",
      {
        inspectionId: before.id,
        from: before.status,
        to: "IN_REVIEW",
      },
    );

    emitInspectionUpdate(
      req.auth!.organisationId,
      before.id,
      {
        inspectionId: before.id,
        version: updated.version,
        status: updated.status,
      },
    );

    ok(res, updated);
  }),
);

// ---------------------------------------------------------
// UPDATE INSPECTION ITEMS AND DEFECTS
// ---------------------------------------------------------

inspectionsRouter.put(
  "/:id/items",
  requireRoles("INSPECTOR", "ADMIN"),
  asyncHandler(async (req, res) => {
    const inspection = await prisma.inspection.findFirst({
      where: {
        id: routeParam(req, "id"),
        organisationId: req.auth!.organisationId,
      },
    });

    if (!inspection) {
      throw new AppError(
        "Inspection not found",
        404,
        "INSPECTION_NOT_FOUND",
      );
    }

    if (
      req.auth!.role === "INSPECTOR" &&
      inspection.assignedInspectorId !== req.auth!.userId
    ) {
      throw new AppError(
        "This inspection is not assigned to you",
        403,
        "NOT_ASSIGNED",
      );
    }

    const version = expectedVersion(req);

    if (version === undefined) {
      throw new AppError(
        "Send the inspection version in If-Match or request body",
        428,
        "VERSION_REQUIRED",
      );
    }

    if (version !== inspection.version) {
      throw new AppError(
        "Inspection was changed by another user. Reload before editing.",
        409,
        "VERSION_CONFLICT",
      );
    }

    if (!["INSPECTED", "REPAIRED"].includes(inspection.status)) {
      throw new AppError(
        "Items can only be edited before submission or after repair",
        409,
        "INVALID_STATE",
      );
    }

    if (!Array.isArray(req.body.items)) {
      throw new AppError(
        "items must be an array",
        400,
        "VALIDATION_ERROR",
      );
    }

    for (const item of req.body.items) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new AppError(
          "Each inspection item must be an object",
          400,
          "VALIDATION_ERROR",
        );
      }

      if (
        item.severity !== undefined &&
        !["NONE", "MINOR", "MAJOR", "CRITICAL"].includes(
          item.severity,
        )
      ) {
        throw new AppError(
          "Invalid defect severity",
          400,
          "VALIDATION_ERROR",
        );
      }

      if (
        item.confidence !== undefined &&
        (!Number.isFinite(Number(item.confidence)) ||
          Number(item.confidence) < 0 ||
          Number(item.confidence) > 1)
      ) {
        throw new AppError(
          "Confidence must be between 0 and 1",
          400,
          "VALIDATION_ERROR",
        );
      }

      if (
        item.sortOrder !== undefined &&
        (!Number.isInteger(Number(item.sortOrder)) ||
          Number(item.sortOrder) < 0)
      ) {
        throw new AppError(
          "sortOrder must be a non-negative integer",
          400,
          "VALIDATION_ERROR",
        );
      }

      requiredString(item.itemName, "itemName", 160);
    }

    const defects = req.body.items.filter(
      (item: any) =>
        item.severity && item.severity !== "NONE",
    );

    const result = await prisma.$transaction(async (tx) => {
      const claim = await tx.inspection.updateMany({
        where: {
          id: inspection.id,
          organisationId: req.auth!.organisationId,
          version,
          status: {
            in: ["INSPECTED", "REPAIRED"],
          },
        },
        data: {
          version: {
            increment: 1,
          },
        },
      });

      if (claim.count !== 1) {
        throw new AppError(
          "Inspection changed while updating items. Reload and try again.",
          409,
          "VERSION_CONFLICT",
        );
      }

      await tx.inspectionItem.deleteMany({
        where: {
          inspectionId: inspection.id,
        },
      });

      if (req.body.items.length > 0) {
        await tx.inspectionItem.createMany({
          data: req.body.items.map(
            (item: any, index: number) => ({
              inspectionId: inspection.id,
              itemName: requiredString(
                item.itemName,
                "itemName",
                160,
              ),
              result: item.result || null,
              severity: item.severity || null,
              description: item.description || null,
              confidence:
                item.confidence === undefined
                  ? null
                  : Number(item.confidence),
              sortOrder: item.sortOrder ?? index,
            }),
          ),
        });
      }

      await tx.defect.deleteMany({
        where: {
          inspectionId: inspection.id,
        },
      });

      if (defects.length > 0) {
        await tx.defect.createMany({
          data: defects.map((item: any) => ({
            inspectionId: inspection.id,
            itemName: item.itemName,
            severity: item.severity,
            description:
              item.description ||
              item.result ||
              "Defect recorded",
          })),
        });
      }

      return tx.inspection.findFirstOrThrow({
        where: {
          id: inspection.id,
          organisationId: req.auth!.organisationId,
        },
        include: {
          items: {
            orderBy: {
              sortOrder: "asc",
            },
          },
          defects: true,
        },
      });
    });

    await audit(
      req,
      "INSPECTION",
      inspection.id,
      "INSPECTION_ITEMS_UPDATED",
      undefined,
      result,
    );

    emitInspectionUpdate(
      req.auth!.organisationId,
      inspection.id,
      {
        inspectionId: inspection.id,
        version: result.version,
        status: result.status,
      },
    );

    ok(res, result);
  }),
);

// ---------------------------------------------------------
// CANCEL SCHEDULED INSPECTION
// ---------------------------------------------------------

inspectionsRouter.post(
  "/:id/cancel",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const reason = requiredString(
      req.body.reason,
      "reason",
      1000,
    );

    const before = await prisma.inspection.findFirst({
      where: {
        id: routeParam(req, "id"),
        organisationId: req.auth!.organisationId,
      },
    });

    if (!before) {
      throw new AppError(
        "Inspection not found",
        404,
        "INSPECTION_NOT_FOUND",
      );
    }

    if (before.status !== "SCHEDULED") {
      throw new AppError(
        "Only scheduled inspections can be cancelled",
        409,
        "INVALID_STATE",
      );
    }

    const row = await prisma.$transaction(async (tx) => {
      const claim = await tx.inspection.updateMany({
        where: {
          id: before.id,
          organisationId: req.auth!.organisationId,
          status: "SCHEDULED",
          version: before.version,
        },
        data: {
          status: "CANCELLED",
          cancelReason: reason,
          version: {
            increment: 1,
          },
        },
      });

      if (claim.count !== 1) {
        throw new AppError(
          "Inspection changed and can no longer be cancelled. Reload and try again.",
          409,
          "VERSION_CONFLICT",
        );
      }

      if (before.scheduleId) {
        await tx.inspectionSchedule.updateMany({
          where: {
            id: before.scheduleId,
            organisationId: req.auth!.organisationId,
            status: "SCHEDULED",
          },
          data: {
            status: "CANCELLED",
            cancelReason: reason,
          },
        });
      }

      return tx.inspection.findFirstOrThrow({
        where: {
          id: before.id,
          organisationId: req.auth!.organisationId,
        },
      });
    });

    await recordHistory(
      row.id,
      req.auth!.userId,
      "INSPECTION_CANCELLED",
      before.status,
      row.status,
      undefined,
      reason,
    );

    await audit(
      req,
      "INSPECTION",
      row.id,
      "INSPECTION_CANCELLED",
      before,
      row,
    );

    emitInspectionUpdate(
      req.auth!.organisationId,
      row.id,
      {
        inspectionId: row.id,
        version: row.version,
        status: row.status,
      },
    );

    ok(res, row);
  }),
);