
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
import { AppError } from '../../errors/app-error';
import { audit } from '../../services/audit.service';

export const depotsRouter = Router();

depotsRouter.use(authenticate);

depotsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const rows = await prisma.depot.findMany({
      where: {
        organisationId: req.auth!.organisationId,
        ...(req.query.active !== undefined
          ? { isActive: String(req.query.active) === 'true' }
          : {})
      },
      orderBy: {
        name: 'asc'
      }
    });

    ok(res, rows);
  })
);

depotsRouter.post(
  '/',
  requireRoles('ADMIN'),
  asyncHandler(async (req, res) => {
    const row = await prisma.depot.create({
      data: {
        organisationId: req.auth!.organisationId,
        name: requiredString(req.body.name, 'name', 120),
        code: requiredString(req.body.code, 'code', 40).toUpperCase(),
        address: req.body.address || null
      }
    });

    await audit(req, 'DEPOT', row.id, 'DEPOT_CREATED', undefined, row);

    ok(res, row, 201);
  })
);

depotsRouter.patch(
  '/:id',
  requireRoles('ADMIN'),
  asyncHandler(async (req, res) => {
    const id = routeParam(req, 'id');

    const before = await prisma.depot.findFirst({
      where: {
        id,
        organisationId: req.auth!.organisationId
      }
    });

    if (!before) {
      throw new AppError('Depot not found', 404, 'DEPOT_NOT_FOUND');
    }

    const row = await prisma.depot.update({
      where: { id: before.id },
      data: {
        ...(req.body.name !== undefined
          ? { name: req.body.name }
          : {}),
        ...(req.body.code !== undefined
          ? { code: String(req.body.code).toUpperCase() }
          : {}),
        ...(req.body.address !== undefined
          ? { address: req.body.address }
          : {}),
        ...(req.body.isActive !== undefined
          ? { isActive: req.body.isActive }
          : {})
      }
    });

    await audit(req, 'DEPOT', row.id, 'DEPOT_UPDATED', before, row);

    ok(res, row);
  })
);

depotsRouter.delete(
  '/:id',
  requireRoles('ADMIN'),
  asyncHandler(async (req, res) => {
    const result = await prisma.depot.updateMany({
      where: {
        id: routeParam(req, 'id'),
        organisationId: req.auth!.organisationId
      },
      data: {
        isActive: false
      }
    });

    if (!result.count) {
      throw new AppError('Depot not found', 404, 'DEPOT_NOT_FOUND');
    }

    ok(res, { deactivated: true });
  })
);

depotsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const row = await prisma.depot.findFirst({
      where: {
        id: routeParam(req, 'id'),
        organisationId: req.auth!.organisationId
      },
      include: {
        _count: {
          select: {
            vehicles: true,
            users: true
          }
        }
      }
    });

    if (!row) {
      throw new AppError('Depot not found', 404, 'DEPOT_NOT_FOUND');
    }

    ok(res, row);
  })
);
