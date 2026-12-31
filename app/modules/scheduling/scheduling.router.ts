import { Router } from "express";
import { prisma } from "../../config/database.config";
import { authenticate, requireRoles } from "../../middleware/auth.middleware";
import {
  asyncHandler,
  ok,
  requiredString,
  routeParam,
} from "../../utils/http";
import { AppError } from "../../errors/app-error";
import { audit } from "../../services/audit.service";
export const schedulingRouter = Router();
schedulingRouter.use(authenticate);
schedulingRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const rows = await prisma.inspectionSchedule.findMany({
      where: {
        organisationId: req.auth!.organisationId,
        ...(req.query.status
          ? { status: String(req.query.status) as any }
          : {}),
      },
      include: {
        vehicle: true,
        assignedInspector: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
      orderBy: { dueDate: "asc" },
      take: 100,
    });
    ok(res, rows);
  }),
);
schedulingRouter.post(
  "/",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const vehicle = await prisma.vehicle.findFirst({
      where: {
        id: req.body.vehicleId,
        organisationId: req.auth!.organisationId,
        isActive: true,
      },
    });
    if (!vehicle)
      throw new AppError("Vehicle not found", 404, "VEHICLE_NOT_FOUND");
    if (req.body.assignedInspectorId) {
      const inspector = await prisma.user.findFirst({
        where: {
          id: req.body.assignedInspectorId,
          organisationId: req.auth!.organisationId,
          role: "INSPECTOR",
          isActive: true,
        },
      });
      if (!inspector)
        throw new AppError("Inspector not found", 404, "INSPECTOR_NOT_FOUND");
    }
    const dueDate = new Date(requiredString(req.body.dueDate, "dueDate", 40));
    if (Number.isNaN(dueDate.getTime()))
      throw new AppError("Invalid due date", 400, "VALIDATION_ERROR");
    const row = await prisma.$transaction(async (tx) => {
      const schedule = await tx.inspectionSchedule.create({
        data: {
          organisationId: req.auth!.organisationId,
          vehicleId: vehicle.id,
          assignedInspectorId: req.body.assignedInspectorId || null,
          createdById: req.auth!.userId,
          dueDate,
        },
      });
      await tx.inspection.create({
        data: {
          organisationId: req.auth!.organisationId,
          vehicleId: vehicle.id,
          depotId: vehicle.depotId,
          assignedInspectorId: req.body.assignedInspectorId || null,
          scheduleId: schedule.id,
          status: "SCHEDULED",
        },
      });
      return schedule;
    });
    await audit(req, "SCHEDULE", row.id, "SCHEDULE_CREATED", undefined, row);
    ok(res, row, 201);
  }),
);
schedulingRouter.patch(
  "/:id",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const scheduleId = routeParam(req, "id");

    const before = await prisma.inspectionSchedule.findFirst({
      where: {
        id: scheduleId,
        organisationId: req.auth!.organisationId,
      },
    });

    if (!before) {
      throw new AppError("Schedule not found", 404, "SCHEDULE_NOT_FOUND");
    }

    const data: any = {};

    if (req.body.dueDate) {
      const date = new Date(req.body.dueDate);

      if (Number.isNaN(date.getTime())) {
        throw new AppError("Invalid due date", 400, "VALIDATION_ERROR");
      }

      data.dueDate = date;
    }

    if (req.body.assignedInspectorId !== undefined) {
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

      data.assignedInspectorId = req.body.assignedInspectorId;
    }

    const row = await prisma.inspectionSchedule.update({
      where: { id: before.id },
      data,
    });

    await prisma.inspection.updateMany({
      where: {
        scheduleId: row.id,
        organisationId: req.auth!.organisationId,
        status: "SCHEDULED",
      },
      data: {
        assignedInspectorId: row.assignedInspectorId,
      },
    });

    await audit(req, "SCHEDULE", row.id, "SCHEDULE_UPDATED", before, row);

    ok(res, row);
  }),
);
schedulingRouter.post(
  "/:id/cancel",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const scheduleId = routeParam(req, "id");
    const reason = requiredString(req.body.reason, "reason", 1000);

    const row = await prisma.inspectionSchedule.findFirst({
      where: {
        id: scheduleId,
        organisationId: req.auth!.organisationId,
      },
    });

    if (!row) {
      throw new AppError("Schedule not found", 404, "SCHEDULE_NOT_FOUND");
    }

    await prisma.$transaction([
      prisma.inspectionSchedule.update({
        where: { id: row.id },
        data: {
          status: "CANCELLED",
          cancelReason: reason,
        },
      }),
      prisma.inspection.updateMany({
        where: {
          scheduleId: row.id,
          organisationId: req.auth!.organisationId,
          status: "SCHEDULED",
        },
        data: {
          status: "CANCELLED",
          cancelReason: reason,
        },
      }),
    ]);

    ok(res, { cancelled: true });
  }),
);
schedulingRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const scheduleId = routeParam(req, "id");

    const row = await prisma.inspectionSchedule.findFirst({
      where: {
        id: scheduleId,
        organisationId: req.auth!.organisationId,
      },
      include: {
        vehicle: true,
        assignedInspector: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
        createdBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
        inspection: true,
      },
    });

    if (!row) {
      throw new AppError("Schedule not found", 404, "SCHEDULE_NOT_FOUND");
    }

    ok(res, row);
  }),
);
