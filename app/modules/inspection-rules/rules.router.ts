import { Router } from "express";
import { prisma } from "../../config/database.config";
import { authenticate, requireRoles } from "../../middleware/auth.middleware";
import { asyncHandler, ok, requiredString, routeParam } from "../../utils/http";
import { AppError } from "../../errors/app-error";
import { audit } from "../../services/audit.service";
import { applyInspectionRules } from "../../services/workflow.service";
export const rulesRouter = Router();
rulesRouter.use(authenticate);
rulesRouter.get(
  "/",
  requireRoles("ADMIN", "FLEET_MANAGER"),
  asyncHandler(async (req, res) => {
    const rows = await prisma.inspectionRule.findMany({
      where: { organisationId: req.auth!.organisationId },
      include: { conditions: { orderBy: { sortOrder: "asc" } } },
      orderBy: { priorityOrder: "asc" },
    });
    ok(res, rows);
  }),
);
rulesRouter.post(
  "/",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const conditions = req.body.conditions;
    if (!Array.isArray(conditions) || !conditions.length)
      throw new AppError(
        "At least one rule condition is required",
        400,
        "VALIDATION_ERROR",
      );
    const outcome = req.body.outcome;
    if (!["REQUIRE_SIGN_OFF", "AUTO_GROUND"].includes(outcome))
      throw new AppError("Invalid rule outcome", 400, "VALIDATION_ERROR");
    for (const c of conditions) {
      if (
        !["HIGHEST_SEVERITY", "VEHICLE_TYPE", "DEPOT", "ODOMETER"].includes(
          c.field,
        ) ||
        ![
          "EQUALS",
          "NOT_EQUALS",
          "GREATER_THAN",
          "LESS_THAN",
          "IS_ONE_OF",
        ].includes(c.operator)
      )
        throw new AppError(
          "Invalid rule condition field or operator",
          400,
          "VALIDATION_ERROR",
        );
      if (c.operator === "IS_ONE_OF" && !Array.isArray(c.value))
        throw new AppError(
          "IS_ONE_OF requires an array value",
          400,
          "VALIDATION_ERROR",
        );
    }
    if (
      outcome === "REQUIRE_SIGN_OFF" &&
      (!Number.isInteger(req.body.signOffCount) ||
        req.body.signOffCount < 1 ||
        req.body.signOffCount > 3)
    )
      throw new AppError(
        "Sign-off count must be between 1 and 3",
        400,
        "VALIDATION_ERROR",
      );
    if (
      outcome === "REQUIRE_SIGN_OFF" &&
      !["ALL_FLEET_MANAGERS", "ALL_ADMINS", "NAMED_USERS"].includes(
        req.body.signOffGroup,
      )
    )
      throw new AppError("Invalid sign-off group", 400, "VALIDATION_ERROR");
    if (
      req.body.priority &&
      !["LOW", "NORMAL", "HIGH", "URGENT"].includes(req.body.priority)
    )
      throw new AppError("Invalid priority", 400, "VALIDATION_ERROR");
    const row = await prisma.inspectionRule.create({
      data: {
        organisationId: req.auth!.organisationId,
        createdById: req.auth!.userId,
        name: requiredString(req.body.name, "name", 160),
        description: req.body.description || null,
        priorityOrder: Number(req.body.priorityOrder) || 0,
        isEnabled: req.body.isEnabled !== false,
        logicOperator: req.body.logicOperator === "OR" ? "OR" : "AND",
        outcome,
        signOffCount: req.body.signOffCount ?? null,
        signOffGroup: req.body.signOffGroup ?? null,
        namedUserIds: req.body.namedUserIds ?? undefined,
        priority: req.body.priority ?? "NORMAL",
        groundingReason: req.body.groundingReason ?? null,
        conditions: {
          create: conditions.map((c: any, i: number) => ({
            field: c.field,
            operator: c.operator,
            value: c.value,
            sortOrder: c.sortOrder ?? i,
          })),
        },
      },
      include: { conditions: true },
    });
    await audit(req, "INSPECTION_RULE", row.id, "RULE_CREATED", undefined, row);
    ok(res, row, 201);
  }),
);
rulesRouter.patch(
  "/:id",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const before = await prisma.inspectionRule.findFirst({
      where: {
        id: routeParam(req, "id"),
        organisationId: req.auth!.organisationId,
      },
    });
    if (!before) throw new AppError("Rule not found", 404, "RULE_NOT_FOUND");
    const data: any = {};
    for (const k of [
      "name",
      "description",
      "priorityOrder",
      "isEnabled",
      "logicOperator",
      "outcome",
      "signOffCount",
      "signOffGroup",
      "namedUserIds",
      "priority",
      "groundingReason",
    ] as const)
      if (req.body[k] !== undefined) data[k] = req.body[k];
    if (req.body.conditions) {
      data.conditions = {
        deleteMany: {},
        create: req.body.conditions.map((c: any, i: number) => ({
          field: c.field,
          operator: c.operator,
          value: c.value,
          sortOrder: c.sortOrder ?? i,
        })),
      };
    }
    const row = await prisma.inspectionRule.update({
      where: { id: before.id },
      data,
      include: { conditions: true },
    });
    await audit(req, "INSPECTION_RULE", row.id, "RULE_UPDATED", before, row);
    ok(res, row);
  }),
);
rulesRouter.post(
  "/preview/:inspectionId",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const decision = await applyInspectionRules(
      routeParam(req, "inspectionId"),
      req.auth!.organisationId,
    );
    ok(res, {
      matchedRule: decision.rule,
      decision: {
        outcome: decision.outcome,
        signOffCount: decision.signOffCount,
        signOffGroup: decision.signOffGroup,
        priority: decision.priority,
      },
    });
  }),
);
rulesRouter.delete(
  "/:id",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const result = await prisma.inspectionRule.deleteMany({
      where: {
        id: routeParam(req, "id"),
        organisationId: req.auth!.organisationId,
      },
    });
    if (!result.count)
      throw new AppError("Rule not found", 404, "RULE_NOT_FOUND");
    ok(res, { deleted: true });
  }),
);
rulesRouter.post(
  "/reorder",
  requireRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    if (!Array.isArray(req.body.ids))
      throw new AppError("ids must be an array", 400, "VALIDATION_ERROR");
    await prisma.$transaction(
      req.body.ids.map((id: string, index: number) =>
        prisma.inspectionRule.updateMany({
          where: { id, organisationId: req.auth!.organisationId },
          data: { priorityOrder: index + 1 },
        }),
      ),
    );
    ok(res, { reordered: true });
  }),
);
