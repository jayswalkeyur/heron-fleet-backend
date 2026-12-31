
import { Router } from "express";
import { randomBytes } from "node:crypto";
import { isIP } from "node:net";

import { prisma } from "../../config/database.config";
import { authenticate, requireRoles } from "../../middleware/auth.middleware";
import {
  asyncHandler,
  ok,
  requiredString,
  routeParam,
} from "../../utils/http";
import { encryptSecret } from "../../services/crypto.service";
import { AppError } from "../../errors/app-error";
import { audit } from "../../services/audit.service";
import { webhookQueue } from "../../services/queue.service";

export const webhooksRouter = Router();

webhooksRouter.use(authenticate, requireRoles("ADMIN"));

const ALLOWED_EVENTS = ["INSPECTION_STATUS_CHANGED"] as const;

function validateEndpointUrl(value: unknown): string {
  const raw = requiredString(value, "endpointUrl", 1000);

  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    throw new AppError("Invalid webhook endpoint URL", 400, "VALIDATION_ERROR");
  }

  if (url.protocol !== "https:" && process.env.NODE_ENV === "production") {
    throw new AppError(
      "Webhook endpoints must use HTTPS in production",
      400,
      "INSECURE_WEBHOOK",
    );
  }

  if (!["https:", "http:"].includes(url.protocol)) {
    throw new AppError("Unsupported webhook URL protocol", 400, "VALIDATION_ERROR");
  }

  if (url.username || url.password) {
    throw new AppError(
      "Webhook URLs must not contain credentials",
      400,
      "VALIDATION_ERROR",
    );
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");

  const blockedHosts = [
    "localhost",
    "localhost.localdomain",
    "metadata.google.internal",
    "metadata.google",
  ];

 const isPrivateIPv4 = (ip: string): boolean => {
  const parts = ip.split(".").map(Number);

  if (
    parts.length !== 4 ||
    parts.some(
      (part) =>
        !Number.isInteger(part) || part < 0 || part > 255,
    )
  ) {
    return true;
  }

  const a = parts[0]!;
  const b = parts[1]!;

  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19))
  );
};

  if (blockedHosts.includes(hostname)) {
    throw new AppError(
      "Webhook endpoint cannot target a local or metadata host",
      400,
      "UNSAFE_WEBHOOK_URL",
    );
  }

  const ipVersion = isIP(hostname);

  if (
    (ipVersion === 4 && isPrivateIPv4(hostname)) ||
    (ipVersion === 6 &&
      (hostname === "::1" ||
        hostname === "::" ||
        hostname.startsWith("fc") ||
        hostname.startsWith("fd") ||
        hostname.startsWith("fe80:")))
  ) {
    throw new AppError(
      "Webhook endpoint cannot target a private IP address",
      400,
      "UNSAFE_WEBHOOK_URL",
    );
  }

  return url.toString();
}

function validateEvents(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new AppError(
      "At least one valid webhook event is required",
      400,
      "VALIDATION_ERROR",
    );
  }

  if (
    value.some(
      (event) =>
        typeof event !== "string" ||
        !ALLOWED_EVENTS.includes(event as (typeof ALLOWED_EVENTS)[number]),
    )
  ) {
    throw new AppError(
      "One or more webhook events are invalid",
      400,
      "VALIDATION_ERROR",
    );
  }

  return [...new Set(value)];
}

// GET ALL WEBHOOKS
webhooksRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const rows = await prisma.webhook.findMany({
      where: {
        organisationId: req.auth!.organisationId,
      },
      select: {
        id: true,
        name: true,
        endpointUrl: true,
        events: true,
        isActive: true,
        createdAt: true,
        deliveries: {
          orderBy: { createdAt: "desc" },
          take: 3,
          select: {
            id: true,
            event: true,
            responseCode: true,
            attemptCount: true,
            deliveredAt: true,
            lastError: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    ok(res, rows);
  }),
);

// CREATE WEBHOOK
webhooksRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const name = requiredString(req.body.name, "name", 120);
    const endpointUrl = validateEndpointUrl(req.body.endpointUrl);

    const events =
      req.body.events === undefined
        ? ["INSPECTION_STATUS_CHANGED"]
        : validateEvents(req.body.events);

    const secret = randomBytes(32).toString("hex");

    const row = await prisma.webhook.create({
      data: {
        organisationId: req.auth!.organisationId,
        createdById: req.auth!.userId,
        name,
        endpointUrl,
        secretEncrypted: encryptSecret(secret),
        events,
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        endpointUrl: true,
        events: true,
        isActive: true,
        createdAt: true,
      },
    });

    await audit(req, "WEBHOOK", row.id, "WEBHOOK_CREATED");

    ok(
      res,
      {
        ...row,
        secret,
        note: "Store this signing secret securely; it is only shown once.",
      },
      201,
    );
  }),
);

// UPDATE WEBHOOK
webhooksRouter.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    const webhookId = routeParam(req, "id");

    const before = await prisma.webhook.findFirst({
      where: {
        id: webhookId,
        organisationId: req.auth!.organisationId,
      },
      select: {
        id: true,
        name: true,
        endpointUrl: true,
        events: true,
        isActive: true,
        createdAt: true,
      },
    });

    if (!before) {
      throw new AppError("Webhook not found", 404, "WEBHOOK_NOT_FOUND");
    }

    const data: any = {};

    if (req.body.name !== undefined) {
      data.name = requiredString(req.body.name, "name", 120);
    }

    if (req.body.endpointUrl !== undefined) {
      data.endpointUrl = validateEndpointUrl(req.body.endpointUrl);
    }

    if (req.body.events !== undefined) {
      data.events = validateEvents(req.body.events);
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

    if (Object.keys(data).length === 0) {
      throw new AppError(
        "No valid fields provided for update",
        400,
        "EMPTY_UPDATE",
      );
    }

    const row = await prisma.webhook.update({
      where: { id: before.id },
      data,
      select: {
        id: true,
        name: true,
        endpointUrl: true,
        events: true,
        isActive: true,
        createdAt: true,
      },
    });

    await audit(req, "WEBHOOK", row.id, "WEBHOOK_UPDATED", before, row);

    ok(res, row);
  }),
);

// SOFT DELETE WEBHOOK — PRESERVE DELIVERY HISTORY
webhooksRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const webhookId = routeParam(req, "id");

    const result = await prisma.webhook.updateMany({
      where: {
        id: webhookId,
        organisationId: req.auth!.organisationId,
        isActive: true,
      },
      data: {
        isActive: false,
      },
    });

    if (result.count !== 1) {
      throw new AppError("Webhook not found or already disabled", 404, "WEBHOOK_NOT_FOUND");
    }

    await audit(req, "WEBHOOK", webhookId, "WEBHOOK_DELETED");

    ok(res, { deleted: true });
  }),
);

// RETRY WEBHOOK DELIVERY
webhooksRouter.post(
  "/:id/deliveries/:deliveryId/retry",
  asyncHandler(async (req, res) => {
    if (!webhookQueue) {
      throw new AppError(
        "Webhook delivery is currently unavailable. Redis is disabled.",
        503,
        "QUEUE_UNAVAILABLE",
      );
    }

    const webhookId = routeParam(req, "id");
    const deliveryId = routeParam(req, "deliveryId");

    const delivery = await prisma.webhookDelivery.findFirst({
      where: {
        id: deliveryId,
        webhookId,
        webhook: {
          organisationId: req.auth!.organisationId,
          isActive: true,
        },
      },
    });

    if (!delivery) {
      throw new AppError(
        "Webhook delivery not found",
        404,
        "DELIVERY_NOT_FOUND",
      );
    }

    if (delivery.deliveredAt) {
      throw new AppError(
        "Webhook delivery has already succeeded",
        409,
        "DELIVERY_ALREADY_COMPLETED",
      );
    }

    await webhookQueue.add(
      "deliver-webhook",
      { deliveryId: delivery.id },
      {
        jobId: `${delivery.id}-manual-${Date.now()}`,
        attempts: 5,
        backoff: {
          type: "exponential",
          delay: 5000,
        },
      },
    );

    ok(
      res,
      {
        queued: true,
        deliveryId: delivery.id,
      },
      202,
    );
  }),
);
