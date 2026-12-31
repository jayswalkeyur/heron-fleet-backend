import { Router } from "express";
import { VehicleType } from "@prisma/client";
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
export const vehiclesRouter = Router();
vehiclesRouter.use(authenticate);
vehiclesRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const where: any = { organisationId: req.auth!.organisationId };
    if (req.query.depotId) where.depotId = String(req.query.depotId);
    if (req.query.grounded !== undefined)
      where.isGrounded = String(req.query.grounded) === "true";
    if (req.query.search)
      where.registration = { contains: String(req.query.search) };
    const rows = await prisma.vehicle.findMany({
      where,
      include: {
        depot: { select: { id: true, name: true, code: true } },
        driver: { select: { id: true, name: true } },
      },
      orderBy: { registration: "asc" },
      take: 100,
    });
    ok(res, rows);
  }),
);
vehiclesRouter.post(
  "/",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const type = req.body.type as VehicleType;
    if (!Object.values(VehicleType).includes(type))
      throw new AppError("Invalid vehicle type", 400, "VALIDATION_ERROR");
    const depot = await prisma.depot.findFirst({
      where: { id: req.body.depotId, organisationId: req.auth!.organisationId },
    });
    if (!depot) throw new AppError("Depot not found", 404, "DEPOT_NOT_FOUND");
    if (req.body.driverId) {
      const driver = await prisma.driver.findFirst({
        where: {
          id: req.body.driverId,
          organisationId: req.auth!.organisationId,
        },
      });
      if (!driver)
        throw new AppError("Driver not found", 404, "DRIVER_NOT_FOUND");
    }
    const row = await prisma.vehicle.create({
      data: {
        organisationId: req.auth!.organisationId,
        depotId: depot.id,
        driverId: req.body.driverId || null,
        registration: requiredString(
          req.body.registration,
          "registration",
          30,
        ).toUpperCase(),
        type,
        currentOdometer: req.body.currentOdometer ?? null,
        odometerUnit: req.body.odometerUnit ?? null,
      },
    });
    await audit(req, "VEHICLE", row.id, "VEHICLE_CREATED", undefined, row);
    ok(res, row, 201);
  }),
);
vehiclesRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const vehicleId = routeParam(req, "id");

    const row = await prisma.vehicle.findFirst({
      where: {
        id: vehicleId,
        organisationId: req.auth!.organisationId,
      },
      include: {
        depot: true,
        driver: {
          select: { id: true, name: true },
        },
        inspections: {
          orderBy: { createdAt: "desc" },
          take: 10,
        },
      },
    });

    if (!row) {
      throw new AppError("Vehicle not found", 404, "VEHICLE_NOT_FOUND");
    }

    ok(res, row);
  }),
);

vehiclesRouter.patch(
  "/:id",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const vehicleId = routeParam(req, "id");

    const before = await prisma.vehicle.findFirst({
      where: {
        id: vehicleId,
        organisationId: req.auth!.organisationId,
      },
    });

    if (!before) {
      throw new AppError("Vehicle not found", 404, "VEHICLE_NOT_FOUND");
    }

    const data: any = {};

    if (req.body.depotId !== undefined) {
      const depot = await prisma.depot.findFirst({
        where: {
          id: req.body.depotId,
          organisationId: req.auth!.organisationId,
        },
      });

      if (!depot) {
        throw new AppError("Depot not found", 404, "DEPOT_NOT_FOUND");
      }

      data.depotId = depot.id;
    }

    if (req.body.driverId !== undefined) {
      if (req.body.driverId === null || req.body.driverId === "") {
        data.driverId = null;
      } else {
        const driver = await prisma.driver.findFirst({
          where: {
            id: req.body.driverId,
            organisationId: req.auth!.organisationId,
            isActive: true,
          },
        });

        if (!driver) {
          throw new AppError("Driver not found or inactive", 404, "DRIVER_NOT_FOUND");
        }

        data.driverId = driver.id;
      }
    }

    if (req.body.currentOdometer !== undefined) {
      if (
        req.body.currentOdometer !== null &&
        (!Number.isFinite(Number(req.body.currentOdometer)) ||
          Number(req.body.currentOdometer) < 0)
      ) {
        throw new AppError(
          "Current odometer must be a non-negative number",
          400,
          "VALIDATION_ERROR"
        );
      }

      data.currentOdometer =
        req.body.currentOdometer === null
          ? null
          : Number(req.body.currentOdometer);
    }

    if (req.body.odometerUnit !== undefined) {
      data.odometerUnit = req.body.odometerUnit;
    }

    if (req.body.isActive !== undefined) {
      if (typeof req.body.isActive !== "boolean") {
        throw new AppError(
          "isActive must be true or false",
          400,
          "VALIDATION_ERROR"
        );
      }

      data.isActive = req.body.isActive;
    }

    if (req.body.registration !== undefined) {
      data.registration = requiredString(
        req.body.registration,
        "registration",
        30
      ).toUpperCase();
    }

    if (req.body.type !== undefined) {
      if (!Object.values(VehicleType).includes(req.body.type)) {
        throw new AppError(
          "Invalid vehicle type",
          400,
          "VALIDATION_ERROR"
        );
      }

      data.type = req.body.type;
    }

    // Grounding fields are maintained by inspection workflows.
    // Do not expose manual Ground/Unground controls in the vehicle UI.
    if (req.body.isGrounded !== undefined) {
      throw new AppError(
        "Vehicle grounding must be updated through inspection workflows",
        400,
        "VALIDATION_ERROR"
      );
    }

    if (Object.keys(data).length === 0) {
      throw new AppError(
        "No valid fields provided for update",
        400,
        "VALIDATION_ERROR"
      );
    }

    const row = await prisma.vehicle.update({
      where: { id: before.id },
      data,
    });

    await audit(
      req,
      "VEHICLE",
      row.id,
      "VEHICLE_UPDATED",
      before,
      row
    );

    ok(res, row);
  })
);

vehiclesRouter.delete(
  "/:id",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const vehicleId = routeParam(req, "id");

    const result = await prisma.vehicle.updateMany({
      where: {
        id: vehicleId,
        organisationId: req.auth!.organisationId,
      },
      data: { isActive: false },
    });

    if (!result.count) {
      throw new AppError("Vehicle not found", 404, "VEHICLE_NOT_FOUND");
    }

    ok(res, { deactivated: true });
  }),
);
