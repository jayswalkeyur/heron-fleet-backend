
import { Router } from "express";
import { prisma } from "../../config/database.config";
import { authenticate } from "../../middleware/auth.middleware";
import { asyncHandler, ok, routeParam } from "../../utils/http";
import { AppError } from "../../errors/app-error";

export const notificationsRouter = Router();

notificationsRouter.use(authenticate);

notificationsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const rows = await prisma.notification.findMany({
      where: {
        organisationId: req.auth!.organisationId,
        userId: req.auth!.userId,
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    ok(res, rows);
  }),
);

notificationsRouter.post(
  "/:id/read",
  asyncHandler(async (req, res) => {
    const notificationId = routeParam(req, "id");

    const result = await prisma.notification.updateMany({
      where: {
        id: notificationId,
        organisationId: req.auth!.organisationId,
        userId: req.auth!.userId,
      },
      data: { readAt: new Date() },
    });

    if (!result.count) {
      throw new AppError(
        "Notification not found",
        404,
        "NOTIFICATION_NOT_FOUND",
      );
    }

    ok(res, { read: true });
  }),
);
