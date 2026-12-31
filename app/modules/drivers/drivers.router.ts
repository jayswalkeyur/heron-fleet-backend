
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
import {
  encryptSecret,
  decryptSecret,
  sha256
} from '../../services/crypto.service';
import { audit } from '../../services/audit.service';

export const driversRouter = Router();

driversRouter.use(authenticate);

driversRouter.get(
  '/',
  requireRoles('ADMIN', 'FLEET_MANAGER'),
  asyncHandler(async (req, res) => {
    const select: any = {
      id: true,
      name: true,
      isActive: true,
      createdAt: true,
      vehicles: {
        select: {
          id: true,
          registration: true
        }
      }
    };

    if (req.auth!.role === 'ADMIN') {
      select.licenceNumberLast4 = true;
    }

    const rows = await prisma.driver.findMany({
      where: {
        organisationId: req.auth!.organisationId,
        isActive: true
      },
      select,
      orderBy: {
        name: 'asc'
      }
    });

    ok(res, rows);
  })
);

driversRouter.post(
  '/',
  requireRoles('ADMIN'),
  asyncHandler(async (req, res) => {
    const licence = requiredString(
      req.body.licenceNumber,
      'licenceNumber',
      100
    );

    const row = await prisma.driver.create({
      data: {
        organisationId: req.auth!.organisationId,
        name: requiredString(req.body.name, 'name', 160),
        licenceNumberEncrypted: encryptSecret(licence),
        licenceNumberLast4: licence.slice(-4)
      }
    });

    await audit(
      req,
      'DRIVER',
      row.id,
      'DRIVER_CREATED',
      undefined,
      {
        id: row.id,
        name: row.name,
        licenceNumberLast4: row.licenceNumberLast4
      }
    );

    ok(
      res,
      {
        id: row.id,
        name: row.name,
        licenceNumberLast4: row.licenceNumberLast4
      },
      201
    );
  })
);


driversRouter.patch(
  '/:id',
  requireRoles('ADMIN', 'INSPECTOR'),
  asyncHandler(async (req, res) => {
    const id = routeParam(req, 'id');

    const before = await prisma.driver.findFirst({
      where: {
        id,
        organisationId: req.auth!.organisationId
      }
    });

    if (!before) {
      throw new AppError('Driver not found', 404, 'DRIVER_NOT_FOUND');
    }

    const isAdmin = req.auth!.role === 'ADMIN';

    // Inspectors cannot edit driver names.
    if (!isAdmin && req.body.name !== undefined) {
      throw new AppError(
        'Inspectors can only update the driving licence number',
        403,
        'FORBIDDEN'
      );
    }

    const data: any = {};

    // Only Admin can update the driver's name.
    if (isAdmin && req.body.name !== undefined) {
      data.name = requiredString(req.body.name, 'name', 160);
    }

    // Admin and Inspector can update the licence number.
    if (req.body.licenceNumber !== undefined) {
      const licence = requiredString(
        req.body.licenceNumber,
        'licenceNumber',
        100
      );

      data.licenceNumberEncrypted = encryptSecret(licence);
      data.licenceNumberLast4 = licence.slice(-4);
    }

    if (Object.keys(data).length === 0) {
      throw new AppError(
        'No valid fields provided for update',
        400,
        'VALIDATION_ERROR'
      );
    }

    const row = await prisma.driver.update({
      where: { id: before.id },
      data
    });

    await audit(
      req,
      'DRIVER',
      row.id,
      'DRIVER_UPDATED',
      {
        id: before.id,
        name: before.name,
        licenceNumberLast4: before.licenceNumberLast4,
        licenceFingerprint: before.licenceNumberEncrypted
          ? sha256(before.licenceNumberEncrypted)
          : null
      },
      {
        id: row.id,
        name: row.name,
        licenceNumberLast4: row.licenceNumberLast4,
        licenceFingerprint: sha256(row.licenceNumberEncrypted)
      }
    );

    ok(res, {
      id: row.id,
      name: row.name,
      licenceNumberLast4: isAdmin
        ? row.licenceNumberLast4
        : undefined
    });
  })
);


driversRouter.get(
  '/:id/licence',
  requireRoles('ADMIN'),
  asyncHandler(async (req, res) => {
    const row = await prisma.driver.findFirst({
      where: {
        id: routeParam(req, 'id'),
        organisationId: req.auth!.organisationId
      }
    });

    if (!row) {
      throw new AppError('Driver not found', 404, 'DRIVER_NOT_FOUND');
    }

    await audit(req, 'DRIVER', row.id, 'LICENCE_NUMBER_VIEWED');

    ok(res, {
      licenceNumber: decryptSecret(row.licenceNumberEncrypted)
    });
  })
);

driversRouter.get(
  '/:id',
  requireRoles('ADMIN', 'FLEET_MANAGER'),
  asyncHandler(async (req, res) => {
    const row = await prisma.driver.findFirst({
      where: {
        id: routeParam(req, 'id'),
        organisationId: req.auth!.organisationId
      },
      select: {
        id: true,
        name: true,
        isActive: true,
        createdAt: true,
        vehicles: {
          select: {
            id: true,
            registration: true
          }
        }
      }
    });

    if (!row) {
      throw new AppError('Driver not found', 404, 'DRIVER_NOT_FOUND');
    }

    ok(res, row);
  })
);

driversRouter.delete(
  '/:id',
  requireRoles('ADMIN'),
  asyncHandler(async (req, res) => {
    const id = routeParam(req, 'id');

    const result = await prisma.driver.updateMany({
      where: {
        id,
        organisationId: req.auth!.organisationId
      },
      data: {
        isActive: false
      }
    });

    if (!result.count) {
      throw new AppError('Driver not found', 404, 'DRIVER_NOT_FOUND');
    }

    await audit(req, 'DRIVER', id, 'DRIVER_DEACTIVATED');

    ok(res, { deactivated: true });
  })
);
