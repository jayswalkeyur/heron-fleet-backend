
import { prisma } from "../config/database.config";
import { webhookQueue } from "./queue.service";
import { WebhookEvent } from "@prisma/client";

export async function emitWebhook(
  organisationId: string,
  event: WebhookEvent,
  payload: unknown,
): Promise<void> {
  const hooks = await prisma.webhook.findMany({
  where: {
    organisationId,
    isActive: true,
  },
  select: {
    id: true,
    events: true,
  },
});

const matchingHooks = hooks.filter((hook) => {
  const events = Array.isArray(hook.events) ? hook.events : [];
  return events.includes(event);
});

  if (hooks.length === 0) return;

  for (const hook of matchingHooks) {
    const delivery = await prisma.webhookDelivery.create({
      data: {
        webhookId: hook.id,
        event,
        payload: payload as any,
        ...(!webhookQueue && {
          lastError: "Webhook queue unavailable: Redis is disabled.",
        }),
      },
    });

    if (!webhookQueue) {
      continue;
    }

    try {
      await webhookQueue.add(
        "deliver-webhook",
        { deliveryId: delivery.id },
        {
          jobId: delivery.id,
          attempts: 5,
          backoff: {
            type: "exponential",
            delay: 5000,
          },
        },
      );
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Unknown webhook queue error";

      await prisma.webhookDelivery.update({
        where: {
          id: delivery.id,
        },
        data: {
          lastError: `Failed to queue webhook delivery: ${message}`,
        },
      });
    }
  }
}
