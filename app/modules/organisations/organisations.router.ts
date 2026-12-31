
import { Router } from "express";
import { prisma } from "../../config/database.config";
import { authenticate, requireRoles } from "../../middleware/auth.middleware";
import { asyncHandler, ok, requiredString } from "../../utils/http";
import { AppError } from "../../errors/app-error";
import { audit } from "../../services/audit.service";

export const organisationsRouter = Router();

organisationsRouter.use(authenticate);

// GET CURRENT ORGANISATION SETTINGS
organisationsRouter.get(
  "/current",
  asyncHandler(async (req, res) => {
    const row = await prisma.organisation.findUnique({
      where: {
        id: req.auth!.organisationId,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        timezone: true,
        distanceUnit: true,
        inspectionIntervalDays: true,
        createdAt: true,
      },
    });

    if (!row) {
      throw new AppError(
        "Organisation not found",
        404,
        "ORGANISATION_NOT_FOUND",
      );
    }

    ok(res, row);
  }),
);

// UPDATE ORGANISATION SETTINGS — ADMIN ONLY
organisationsRouter.patch(
  "/settings",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const data: any = {};

    // Validate timezone
    if (req.body.timezone !== undefined) {
      const timezone = requiredString(req.body.timezone, "timezone", 100);

      try {
        new Intl.DateTimeFormat("en-US", {
          timeZone: timezone,
        }).format();
      } catch {
        throw new AppError(
          "Invalid timezone",
          400,
          "VALIDATION_ERROR",
        );
      }

      data.timezone = timezone;
    }

    // Validate distance unit
    if (req.body.distanceUnit !== undefined) {
      if (
        typeof req.body.distanceUnit !== "string" ||
        !["KM", "MILES"].includes(req.body.distanceUnit)
      ) {
        throw new AppError(
          "distanceUnit must be KM or MILES",
          400,
          "VALIDATION_ERROR",
        );
      }

      data.distanceUnit = req.body.distanceUnit;
    }

    // Validate inspection interval
    if (req.body.inspectionIntervalDays !== undefined) {
      const value = req.body.inspectionIntervalDays;

      if (
        (typeof value !== "number" && typeof value !== "string") ||
        String(value).trim() === ""
      ) {
        throw new AppError(
          "Inspection interval must be a valid number",
          400,
          "VALIDATION_ERROR",
        );
      }

      const days = Number(value);

      if (!Number.isInteger(days) || days < 1 || days > 3650) {
        throw new AppError(
          "Inspection interval must be between 1 and 3650 days",
          400,
          "VALIDATION_ERROR",
        );
      }

      data.inspectionIntervalDays = days;
    }

    // Prevent empty updates
    if (Object.keys(data).length === 0) {
      throw new AppError(
        "No settings provided for update",
        400,
        "EMPTY_UPDATE",
      );
    }

    const before = await prisma.organisation.findUnique({
      where: {
        id: req.auth!.organisationId,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        timezone: true,
        distanceUnit: true,
        inspectionIntervalDays: true,
      },
    });

    if (!before) {
      throw new AppError(
        "Organisation not found",
        404,
        "ORGANISATION_NOT_FOUND",
      );
    }

    const row = await prisma.organisation.update({
      where: {
        id: before.id,
      },
      data,
      select: {
        id: true,
        name: true,
        slug: true,
        timezone: true,
        distanceUnit: true,
        inspectionIntervalDays: true,
      },
    });

    await audit(
      req,
      "ORGANISATION",
      row.id,
      "SETTINGS_UPDATED",
      before,
      row,
    );

    ok(res, row);
  }),
);
