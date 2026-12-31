
import { Router } from 'express';
import multer from 'multer';
import { createHash, randomUUID } from 'node:crypto';
import {
  PutObjectCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3';

import { prisma } from '../../config/database.config';
import { s3 } from '../../config/storage.config';
import { env } from '../../config/env.config';
import {
  authenticate,
  requireRoles,
} from '../../middleware/auth.middleware';
import {
  asyncHandler,
  ok,
  requiredString,
  routeParam,
} from '../../utils/http';
import { AppError } from '../../errors/app-error';
import { pdfQueue } from '../../services/queue.service';
import { audit } from '../../services/audit.service';

export const reportsRouter = Router();

reportsRouter.use(authenticate);

const upload = multer({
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

// Upload inspection PDF
reportsRouter.post(
  '/upload',
  requireRoles('INSPECTOR', 'ADMIN'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!pdfQueue) {
      throw new AppError(
        'PDF processing is currently unavailable. Redis is disabled.',
        503,
        'QUEUE_UNAVAILABLE'
      );
    }

    if (!req.file) {
      throw new AppError(
        'PDF file is required in field "file"',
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

    let inspection: any = null;

    if (req.body.inspectionId) {
      inspection = await prisma.inspection.findFirst({
        where: {
          id: req.body.inspectionId,
          organisationId: req.auth!.organisationId,
        },
      });

      if (!inspection) {
        throw new AppError(
          'Inspection not found',
          404,
          'INSPECTION_NOT_FOUND'
        );
      }

      if (
        inspection.status !== 'SCHEDULED' &&
        inspection.status !== 'INSPECTED'
      ) {
        throw new AppError(
          'Report cannot be uploaded in this inspection state',
          409,
          'INVALID_STATE'
        );
      }

      if (
        inspection.assignedInspectorId &&
        inspection.assignedInspectorId !== req.auth!.userId &&
        req.auth!.role === 'INSPECTOR'
      ) {
        throw new AppError(
          'Inspection is assigned to another inspector',
          403,
          'NOT_ASSIGNED'
        );
      }
    } else {
      const registration = requiredString(
        req.body.vehicleRegistration,
        'vehicleRegistration',
        30
      ).toUpperCase();

      const vehicle = await prisma.vehicle.findFirst({
        where: {
          organisationId: req.auth!.organisationId,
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

      inspection = await prisma.inspection.create({
        data: {
          organisationId: req.auth!.organisationId,
          vehicleId: vehicle.id,
          depotId: vehicle.depotId,
          assignedInspectorId: req.auth!.userId,
          status: 'INSPECTED',
        },
      });
    }

    const sha256 = createHash('sha256')
      .update(req.file.buffer)
      .digest('hex');

    const existing = await prisma.inspectionReport.findFirst({
      where: {
        inspectionId: inspection.id,
        sha256,
      },
    });

    if (existing) {
      throw new AppError(
        'This PDF has already been uploaded to this inspection',
        409,
        'DUPLICATE_REPORT'
      );
    }

    const objectKey =
      `${req.auth!.organisationId}/${inspection.id}/${randomUUID()}.pdf`;

    await s3.send(
      new PutObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: objectKey,
        Body: req.file.buffer,
        ContentType: 'application/pdf',
        Metadata: { sha256 },
      })
    );

    const report = await prisma.inspectionReport.create({
      data: {
        inspectionId: inspection.id,
        uploadedById: req.auth!.userId,
        originalFilename: req.file.originalname.slice(0, 255),
        objectKey,
        mimeType: 'application/pdf',
        sizeBytes: req.file.size,
        sha256,
        processingStatus: 'PENDING',
      },
    });

    await prisma.inspection.update({
      where: { id: inspection.id },
      data: {
        status: 'INSPECTED',
        version: { increment: 1 },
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
        removeOnComplete: 500,
        removeOnFail: 1000,
      }
    );

    await audit(
      req,
      'INSPECTION_REPORT',
      report.id,
      'REPORT_UPLOADED',
      undefined,
      {
        inspectionId: inspection.id,
        sha256,
        sizeBytes: req.file.size,
      }
    );

    ok(
      res,
      {
        reportId: report.id,
        inspectionId: inspection.id,
        processingStatus: 'PENDING',
      },
      202
    );
  })
);

// Download inspection PDF
reportsRouter.get(
  '/:id/download',
  asyncHandler(async (req, res) => {
    const report = await prisma.inspectionReport.findFirst({
      where: {
        id: routeParam(req, 'id'),
        inspection: {
          organisationId: req.auth!.organisationId,
        },
      },
    });

    if (!report) {
      throw new AppError(
        'Report not found',
        404,
        'REPORT_NOT_FOUND'
      );
    }

    const inspectionAccess = await prisma.inspection.findUnique({
      where: { id: report.inspectionId },
      select: {
        assignedInspectorId: true,
        submittedById: true,
      },
    });

    if (
      req.auth!.role === 'INSPECTOR' &&
      inspectionAccess?.assignedInspectorId !== req.auth!.userId &&
      inspectionAccess?.submittedById !== req.auth!.userId
    ) {
      throw new AppError('Forbidden', 403, 'FORBIDDEN');
    }

    const object = await s3.send(
      new GetObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: report.objectKey,
      })
    );

    res.setHeader('Content-Type', 'application/pdf');

    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${report.originalFilename.replaceAll('"', '')}"`
    );

    if (object.Body) {
      for await (const chunk of object.Body as any) {
        res.write(chunk);
      }
    }

    res.end();
  })
);

// Get inspection report
reportsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
   const report = await prisma.inspectionReport.findFirst({
  where: {
    id: routeParam(req, 'id'),
    inspection: {
      organisationId: req.auth!.organisationId,
    },
  },
  include: {
    inspection: {
      select: {
        id: true,
        organisationId: true,
        assignedInspectorId: true,
        submittedById: true,
        status: true,
        vehicleId: true,
      },
    },
  },
});

    if (!report) {
      throw new AppError(
        'Report not found',
        404,
        'REPORT_NOT_FOUND'
      );
    }

    if (
      req.auth!.role === 'INSPECTOR' &&
      report.inspection.assignedInspectorId !== req.auth!.userId &&
      report.inspection.submittedById !== req.auth!.userId
    ) {
      throw new AppError('Forbidden', 403, 'FORBIDDEN');
    }

    ok(res, {
      ...report,
      extractedText: undefined,
    });
  })
);

// Retry failed PDF processing
reportsRouter.post(
  '/:id/retry',
  requireRoles('ADMIN', 'INSPECTOR'),
  asyncHandler(async (req, res) => {
    if (!pdfQueue) {
      throw new AppError(
        'PDF processing is currently unavailable. Redis is disabled.',
        503,
        'QUEUE_UNAVAILABLE'
      );
    }

    const report = await prisma.inspectionReport.findFirst({
      where: {
        id: routeParam(req, 'id'),
        inspection: {
          organisationId: req.auth!.organisationId,
        },
      },
      include: {
        inspection: true,
      },
    });

    if (!report) {
      throw new AppError(
        'Report not found',
        404,
        'REPORT_NOT_FOUND'
      );
    }

    if (
      req.auth!.role === 'INSPECTOR' &&
      report.inspection.assignedInspectorId !== req.auth!.userId &&
      report.uploadedById !== req.auth!.userId
    ) {
      throw new AppError('Forbidden', 403, 'FORBIDDEN');
    }

    if (report.processingStatus !== 'FAILED') {
      throw new AppError(
        'Only failed reports can be retried',
        409,
        'INVALID_STATE'
      );
    }

    await prisma.inspectionReport.update({
      where: { id: report.id },
      data: {
        processingStatus: 'PENDING',
        processingError: null,
        processedAt: null,
      },
    });

    await pdfQueue.add(
      'extract-report',
      { reportId: report.id },
      {
        jobId: `${report.id}-retry-${Date.now()}`,
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 3000,
        },
      }
    );

    ok(
      res,
      {
        reportId: report.id,
        processingStatus: 'PENDING',
      },
      202
    );
  })
);
