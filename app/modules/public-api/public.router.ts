
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { createHash, randomUUID } from 'node:crypto';

import { prisma } from '../../config/database.config';
import { authenticateApiKey } from '../../middleware/api-key.middleware';
import {
  asyncHandler,
  ok,
  requiredString,
  routeParam,
} from '../../utils/http';
import { AppError } from '../../errors/app-error';
import { env } from '../../config/env.config';
import { s3 } from '../../config/storage.config';
import { pdfQueue } from '../../services/queue.service';
import { auditApiKey } from '../../services/audit.service';

export const publicRouter = Router();

publicRouter.use(
  rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  }),
  authenticateApiKey
);

const partnerUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.MAX_PDF_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) =>
    file.mimetype === 'application/pdf' &&
    file.originalname.toLowerCase().endsWith('.pdf')
      ? cb(null, true)
      : cb(
          new AppError(
            'Only PDF files are accepted',
            415,
            'INVALID_FILE_TYPE'
          )
        ),
});

// List partner inspections
publicRouter.get(
  '/inspections',
  asyncHandler(async (req, res) => {
    const where: any = {
      organisationId: req.apiKeyContext!.organisationId,
    };

    if (req.query.status) where.status = String(req.query.status);

    if (req.query.changedSince) {
      where.updatedAt = {
        gt: new Date(String(req.query.changedSince)),
      };
    }

    const limit = Math.min(
      Math.max(Number(req.query.limit) || 50, 1),
      100
    );

    const rows = await prisma.inspection.findMany({
      where,
      include: {
        vehicle: {
          select: {
            registration: true,
            type: true,
          },
        },
        depot: {
          select: {
            name: true,
          },
        },
      },
      orderBy: { id: 'asc' },
      take: limit + 1,
      ...(typeof req.query.cursor === 'string'
        ? {
            cursor: { id: req.query.cursor },
            skip: 1,
          }
        : {}),
    });

    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit);

    ok(res, {
      items,
      nextCursor: hasMore ? items[items.length - 1]?.id : null,
    });
  })
);

// Get partner inspection
publicRouter.get(
  '/inspections/:id',
  asyncHandler(async (req, res) => {
    const row = await prisma.inspection.findFirst({
      where: {
        id: routeParam(req, 'id'),
        organisationId: req.apiKeyContext!.organisationId,
      },
      include: {
        vehicle: true,
        items: true,
        defects: true,
        signOffs: true,
      },
    });

    if (!row) {
      throw new AppError(
        'Inspection not found',
        404,
        'INSPECTION_NOT_FOUND'
      );
    }

    ok(res, row);
  })
);

// Create partner inspection
publicRouter.post(
  '/inspections',
  asyncHandler(async (req, res) => {
    const registration = requiredString(
      req.body.vehicleRegistration,
      'vehicleRegistration',
      30
    ).toUpperCase();

    const vehicle = await prisma.vehicle.findFirst({
      where: {
        organisationId: req.apiKeyContext!.organisationId,
        registration,
        isActive: true,
      },
    });

    if (!vehicle) {
      throw new AppError(
        'Vehicle not found',
        404,
        'VEHICLE_NOT_FOUND'
      );
    }

    const row = await prisma.inspection.create({
      data: {
        organisationId: vehicle.organisationId,
        vehicleId: vehicle.id,
        depotId: vehicle.depotId,
        status: 'INSPECTED',
        inspectionDate: req.body.inspectionDate
          ? new Date(req.body.inspectionDate)
          : null,
        inspectorName: req.body.inspectorName || null,
        odometerValue: req.body.odometerValue ?? null,
        odometerUnit: req.body.odometerUnit ?? null,
        defectCount: req.body.defectCount ?? null,
        highestSeverity: req.body.highestSeverity ?? null,
      },
    });

    await auditApiKey(
      req,
      'INSPECTION',
      row.id,
      'PARTNER_INSPECTION_CREATED',
      { apiKeyId: req.apiKeyContext!.id }
    );

    ok(res, row, 201);
  })
);

// Record partner repair
publicRouter.post(
  '/inspections/:id/repairs',
  asyncHandler(async (req, res) => {
    const inspection = await prisma.inspection.findFirst({
      where: {
        id: routeParam(req, 'id'),
        organisationId: req.apiKeyContext!.organisationId,
        status: 'DEFECTS_FOUND',
      },
    });

    if (!inspection) {
      throw new AppError(
        'Defects-found inspection not found',
        404,
        'INSPECTION_NOT_FOUND'
      );
    }

    if (req.body.defectId) {
      const defect = await prisma.defect.findFirst({
        where: {
          id: req.body.defectId,
          inspectionId: inspection.id,
        },
      });

      if (!defect) {
        throw new AppError(
          'Defect does not belong to this inspection',
          404,
          'DEFECT_NOT_FOUND'
        );
      }

      await prisma.defect.update({
        where: { id: defect.id },
        data: { isResolved: true },
      });
    }

    const row = await prisma.repair.create({
      data: {
        inspectionId: inspection.id,
        defectId: req.body.defectId || null,
        recordedById: req.apiKeyContext!.createdById,
        workOrderRef: requiredString(
          req.body.workOrderRef,
          'workOrderRef',
          120
        ),
        description: requiredString(
          req.body.description,
          'description',
          5000
        ),
      },
    });

    const remaining = await prisma.defect.count({
      where: {
        inspectionId: inspection.id,
        isResolved: false,
      },
    });

    if (remaining === 0) {
      await prisma.inspection.update({
        where: { id: inspection.id },
        data: {
          status: 'REPAIRED',
          version: { increment: 1 },
        },
      });
    }

    await auditApiKey(
      req,
      'REPAIR',
      row.id,
      'PARTNER_REPAIR_RECORDED',
      { inspectionId: inspection.id }
    );

    ok(
      res,
      {
        repair: row,
        inspectionStatus:
          remaining === 0 ? 'REPAIRED' : 'DEFECTS_FOUND',
      },
      201
    );
  })
);

// Partner PDF upload
publicRouter.post(
  '/inspections/upload',
  partnerUpload.single('file'),
  asyncHandler(async (req, res) => {
    if (!pdfQueue) {
  throw new AppError(
    'Inspection processing is currently unavailable.',
    503,
    'QUEUE_UNAVAILABLE'
  );
}

    if (!req.file) {
      throw new AppError(
        'PDF file is required',
        400,
        'FILE_REQUIRED'
      );
    }

    if (req.file.buffer.subarray(0, 5).toString() !== '%PDF-') {
      throw new AppError(
        'Uploaded file is not a valid PDF document',
        415,
        'INVALID_FILE_TYPE'
      );
    }

    const registration = requiredString(
      req.body.vehicleRegistration,
      'vehicleRegistration',
      30
    ).toUpperCase();

    const vehicle = await prisma.vehicle.findFirst({
      where: {
        organisationId: req.apiKeyContext!.organisationId,
        registration,
        isActive: true,
      },
    });

    if (!vehicle) {
      throw new AppError(
        'Vehicle not found',
        404,
        'VEHICLE_NOT_FOUND'
      );
    }

    const inspection = await prisma.inspection.create({
      data: {
        organisationId: vehicle.organisationId,
        vehicleId: vehicle.id,
        depotId: vehicle.depotId,
        status: 'INSPECTED',
      },
    });

    const sha256 = createHash('sha256')
      .update(req.file.buffer)
      .digest('hex');

    const objectKey =
      `${vehicle.organisationId}/${inspection.id}/${randomUUID()}.pdf`;

    await s3.send(
      new PutObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: objectKey,
        Body: req.file.buffer,
        ContentType: 'application/pdf',
      })
    );

    const report = await prisma.inspectionReport.create({
      data: {
        inspectionId: inspection.id,
        uploadedById: req.apiKeyContext!.createdById,
        originalFilename: req.file.originalname.slice(0, 255),
        objectKey,
        mimeType: 'application/pdf',
        sizeBytes: req.file.size,
        sha256,
        processingStatus: 'PENDING',
      },
    });

    await pdfQueue.add(
      'extract-report',
      { reportId: report.id },
      {
        jobId: report.id,
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 3000,
        },
      }
    );

    await auditApiKey(
      req,
      'INSPECTION_REPORT',
      report.id,
      'PARTNER_REPORT_UPLOADED',
      { inspectionId: inspection.id }
    );

    ok(
      res,
      {
        inspectionId: inspection.id,
        reportId: report.id,
        processingStatus: 'PENDING',
      },
      202
    );
  })
);
