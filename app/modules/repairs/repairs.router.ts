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
import { recordHistory } from "../../services/workflow.service";
import { audit } from "../../services/audit.service";
import { emitWebhook } from "../../services/webhook.service";
import { emitInspectionUpdate } from "../../sockets/socket.instance";
export const repairsRouter = Router();
repairsRouter.use(authenticate);
repairsRouter.post(
  "/",
  requireRoles("ADMIN", "FLEET_MANAGER"),
  asyncHandler(async (req, res) => {
    const inspection = await prisma.inspection.findFirst({
      where: {
        id: req.body.inspectionId,
        organisationId: req.auth!.organisationId,
      },
    });
    if (!inspection)
      throw new AppError("Inspection not found", 404, "INSPECTION_NOT_FOUND");
    if (inspection.status !== "DEFECTS_FOUND")
      throw new AppError(
        "Repairs can only be recorded for inspections with defects",
        409,
        "INVALID_STATE",
      );
    if (req.body.defectId) {
      const defect = await prisma.defect.findFirst({
        where: { id: req.body.defectId, inspectionId: inspection.id },
      });
      if (!defect)
        throw new AppError(
          "Defect does not belong to this inspection",
          404,
          "DEFECT_NOT_FOUND",
        );
    }
    const row = await prisma.repair.create({
      data: {
        inspectionId: inspection.id,
        defectId: req.body.defectId || null,
        recordedById: req.auth!.userId,
        workOrderRef: requiredString(
          req.body.workOrderRef,
          "workOrderRef",
          120,
        ),
        description: requiredString(req.body.description, "description", 5000),
        repairedAt: req.body.repairedAt
          ? new Date(req.body.repairedAt)
          : new Date(),
      },
    });
    const unresolved = await prisma.defect.count({
      where: { inspectionId: inspection.id, isResolved: false },
    });
    if (req.body.defectId)
      await prisma.defect.update({
        where: { id: req.body.defectId },
        data: { isResolved: true },
      });
    const remaining = await prisma.defect.count({
      where: { inspectionId: inspection.id, isResolved: false },
    });
    if (remaining === 0)
      await prisma.inspection.update({
        where: { id: inspection.id },
        data: { status: "REPAIRED", version: { increment: 1 } },
      });
    await recordHistory(
      inspection.id,
      req.auth!.userId,
      "REPAIR_RECORDED",
      inspection.status,
      remaining === 0 ? "REPAIRED" : inspection.status,
      {
        repairId: row.id,
        unresolvedBefore: unresolved,
        unresolvedAfter: remaining,
      },
    );
    await audit(req, "REPAIR", row.id, "REPAIR_RECORDED", undefined, row);
    if (remaining === 0) {
      await emitWebhook(req.auth!.organisationId, "INSPECTION_STATUS_CHANGED", {
        inspectionId: inspection.id,
        from: "DEFECTS_FOUND",
        to: "REPAIRED",
      });
      emitInspectionUpdate(req.auth!.organisationId, inspection.id, {
        inspectionId: inspection.id,
        status: "REPAIRED",
      });
    }
    ok(res, row, 201);
  }),
);
repairsRouter.get(
  "/inspection/:inspectionId",
  asyncHandler(async (req, res) => {
    const inspectionId = routeParam(req, "inspectionId");

    const inspection = await prisma.inspection.findFirst({
      where: {
        id: inspectionId,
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

    const rows = await prisma.repair.findMany({
      where: { inspectionId: inspection.id },
      include: {
        recordedBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
        defect: true,
      },
      orderBy: { repairedAt: "desc" },
    });

    ok(res, rows);
  }),
);
