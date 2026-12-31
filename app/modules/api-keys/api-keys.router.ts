
import { Router } from 'express';
import { prisma } from '../../config/database.config';
import {
  authenticate,
  requireRoles
} from '../../middleware/auth.middleware';
import {
  asyncHandler,
  ok,
  requiredString,
  routeParam
} from '../../utils/http';
import {
  randomApiKey,
  sha256
} from '../../services/crypto.service';
import { audit } from '../../services/audit.service';

export const apiKeysRouter = Router();

apiKeysRouter.use(authenticate, requireRoles('ADMIN'));

apiKeysRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const rows = await prisma.apiKey.findMany({
      where: {
        organisationId: req.auth!.organisationId
      },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        mode: true,
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true
      },
      orderBy: {
        createdAt: 'desc'
      }
    });

    ok(res, rows);
  })
);

apiKeysRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const raw = randomApiKey();

    const row = await prisma.apiKey.create({
      data: {
        organisationId: req.auth!.organisationId,
        createdById: req.auth!.userId,
        name: requiredString(req.body.name, 'name', 120),
        keyPrefix: raw.slice(0, 15),
        keyHash: sha256(raw),
        mode:
          req.body.mode === 'READ_WRITE'
            ? 'READ_WRITE'
            : 'READ_ONLY',
        expiresAt: req.body.expiresAt
          ? new Date(req.body.expiresAt)
          : null
      }
    });

    await audit(req, 'API_KEY', row.id, 'API_KEY_CREATED');

    ok(
      res,
      {
        id: row.id,
        name: row.name,
        key: raw,
        mode: row.mode,
        expiresAt: row.expiresAt,
        note: 'Copy this key now. It cannot be retrieved again.'
      },
      201
    );
  })
);

apiKeysRouter.post(
  '/:id/revoke',
  asyncHandler(async (req, res) => {
    const id = routeParam(req, 'id');

    const row = await prisma.apiKey.updateMany({
      where: {
        id,
        organisationId: req.auth!.organisationId,
        revokedAt: null
      },
      data: {
        revokedAt: new Date()
      }
    });

    if (!row.count) {
      return res.status(404).json({
        success: false,
        error: {
          code: 'API_KEY_NOT_FOUND',
          message: 'API key not found'
        }
      });
    }

    await audit(req, 'API_KEY', id, 'API_KEY_REVOKED');

    ok(res, { revoked: true });
  })
);
