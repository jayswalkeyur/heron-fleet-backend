
import { Router } from "express";
import argon2 from "argon2";
import { UserRole } from "@prisma/client";
import { prisma } from "../../config/database.config";
import { authenticate, requireRoles } from "../../middleware/auth.middleware";
import { AppError } from "../../errors/app-error";
import {
  asyncHandler,
  ok,
  pageParams,
  requiredString,
  routeParam,
} from "../../utils/http";
import { audit } from "../../services/audit.service";

export const usersRouter = Router();

usersRouter.use(authenticate);

// GET ALL USERS — ADMIN ONLY
usersRouter.get(
  "/",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const p = pageParams(req);

    const where: any = {
      organisationId: req.auth!.organisationId,
    };

    if (req.query.role !== undefined) {
      const role = String(req.query.role);

      if (!Object.values(UserRole).includes(role as UserRole)) {
        throw new AppError("Invalid role filter", 400, "VALIDATION_ERROR");
      }

      where.role = role;
    }

    if (req.query.active !== undefined) {
      const active = String(req.query.active);

      if (active !== "true" && active !== "false") {
        throw new AppError(
          "Active filter must be true or false",
          400,
          "VALIDATION_ERROR",
        );
      }

      where.isActive = active === "true";
    }

    const rows = await prisma.user.findMany({
      where,
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        timezone: true,
        depotId: true,
        isActive: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      ...p,
    });

    const hasMore = rows.length > p.take;
    const data = rows.slice(0, p.take);

    ok(res, {
      items: data,
      nextCursor: hasMore ? data[data.length - 1]?.id : null,
    });
  }),
);

// CREATE USER — ADMIN ONLY
usersRouter.post(
  "/",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const email = requiredString(req.body.email, "email", 191).toLowerCase();
    const password = requiredString(req.body.password, "password", 200);

    if (password.length < 10) {
      throw new AppError(
        "Password must contain at least 10 characters",
        400,
        "WEAK_PASSWORD",
      );
    }

    const role = req.body.role as UserRole;

    if (!Object.values(UserRole).includes(role)) {
      throw new AppError("Invalid role", 400, "VALIDATION_ERROR");
    }

    let depotId: string | undefined;

    if (req.body.depotId !== undefined && req.body.depotId !== null) {
      depotId = requiredString(req.body.depotId, "depotId", 191);

      const depot = await prisma.depot.findFirst({
        where: {
          id: depotId,
          organisationId: req.auth!.organisationId,
        },
      });

      if (!depot) {
        throw new AppError("Depot not found", 404, "DEPOT_NOT_FOUND");
      }
    }

    const timezone =
      req.body.timezone === undefined
        ? "UTC"
        : requiredString(req.body.timezone, "timezone", 100);

    const data: any = {
      organisationId: req.auth!.organisationId,
      email,
      passwordHash: await argon2.hash(password),
      firstName: requiredString(req.body.firstName, "firstName", 100),
      lastName: requiredString(req.body.lastName, "lastName", 100),
      role,
      timezone,
      ...(depotId ? { depotId } : {}),
    };

    const user = await prisma.user.create({
      data,
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        timezone: true,
        depotId: true,
        isActive: true,
      },
    });

    await audit(req, "USER", user.id, "USER_CREATED", undefined, user);

    ok(res, user, 201);
  }),
);

// UPDATE USER — ADMIN ONLY
usersRouter.patch(
  "/:id",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const userId = routeParam(req, "id");

    const before = await prisma.user.findFirst({
      where: {
        id: userId,
        organisationId: req.auth!.organisationId,
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        timezone: true,
        depotId: true,
        isActive: true,
        createdAt: true,
      },
    });

    if (!before) {
      throw new AppError("User not found", 404, "USER_NOT_FOUND");
    }

    const data: any = {};

    if (req.body.firstName !== undefined) {
      data.firstName = requiredString(req.body.firstName, "firstName", 100);
    }

    if (req.body.lastName !== undefined) {
      data.lastName = requiredString(req.body.lastName, "lastName", 100);
    }

    if (req.body.timezone !== undefined) {
      data.timezone = requiredString(req.body.timezone, "timezone", 100);
    }

    if (req.body.role !== undefined) {
      const role = req.body.role as UserRole;

      if (!Object.values(UserRole).includes(role)) {
        throw new AppError("Invalid role", 400, "VALIDATION_ERROR");
      }

      data.role = role;
    }

    if (req.body.isActive !== undefined) {
      if (typeof req.body.isActive !== "boolean") {
        throw new AppError(
          "isActive must be a boolean",
          400,
          "VALIDATION_ERROR",
        );
      }

      data.isActive = req.body.isActive;
    }

    if (req.body.depotId !== undefined) {
      if (req.body.depotId === null) {
        data.depotId = null;
      } else {
        const depotId = requiredString(req.body.depotId, "depotId", 191);

        const depot = await prisma.depot.findFirst({
          where: {
            id: depotId,
            organisationId: req.auth!.organisationId,
          },
        });

        if (!depot) {
          throw new AppError("Depot not found", 404, "DEPOT_NOT_FOUND");
        }

        data.depotId = depotId;
      }
    }

    if (req.body.password !== undefined) {
      const password = requiredString(req.body.password, "password", 200);

      if (password.length < 10) {
        throw new AppError(
          "Password must contain at least 10 characters",
          400,
          "WEAK_PASSWORD",
        );
      }

      data.passwordHash = await argon2.hash(password);
    }

    if (Object.keys(data).length === 0) {
      throw new AppError(
        "No valid fields provided for update",
        400,
        "EMPTY_UPDATE",
      );
    }

    const user = await prisma.user.update({
      where: { id: before.id },
      data,
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        timezone: true,
        depotId: true,
        isActive: true,
      },
    });

    await audit(req, "USER", user.id, "USER_UPDATED", before, user);

    ok(res, user);
  }),
);

// GET USER DETAILS — ADMIN ONLY
usersRouter.get(
  "/:id",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const userId = routeParam(req, "id");

    const user = await prisma.user.findFirst({
      where: {
        id: userId,
        organisationId: req.auth!.organisationId,
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        timezone: true,
        depotId: true,
        isActive: true,
        createdAt: true,
      },
    });

    if (!user) {
      throw new AppError("User not found", 404, "USER_NOT_FOUND");
    }

    ok(res, user);
  }),
);
