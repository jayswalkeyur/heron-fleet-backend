
import { Router } from 'express';
import { prisma } from '../../config/database.config';
import {
  authenticate,
  requireRoles,
} from '../../middleware/auth.middleware';
import { asyncHandler, ok,routeParam  } from '../../utils/http';
import { exportQueue } from '../../services/queue.service';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { s3 } from '../../config/storage.config';
import { env } from '../../config/env.config';
import { AppError } from '../../errors/app-error';

export const exportsRouter = Router();

exportsRouter.use(
  authenticate,
  requireRoles('ADMIN', 'FLEET_MANAGER')
);

// Create inspection CSV export
exportsRouter.post(
  '/inspections',
  asyncHandler(async (req, res) => {
    // Prevent creating export records when Redis is unavailable.
    if (!exportQueue) {
      throw new AppError(
        'Export processing is currently unavailable. Redis is disabled.',
        503,
        'QUEUE_UNAVAILABLE'
      );
    }

    const job = await prisma.exportJob.create({
      data: {
        organisationId: req.auth!.organisationId,
        requestedById: req.auth!.userId,
        status: 'QUEUED',
        filters: req.body || {},
      },
    });

    await exportQueue.add(
      'inspection-csv',
      { exportJobId: job.id },
      {
        jobId: job.id,
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 5000,
        },
      }
    );

    ok(
      res,
      {
        exportJobId: job.id,
        status: 'QUEUED',
      },
      202
    );
  })
);

// Get export job status
exportsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const row = await prisma.exportJob.findFirst({
      where: {
        id: routeParam(req, 'id'),
        organisationId: req.auth!.organisationId,
        requestedById: req.auth!.userId,
      },
    });

    if (!row) {
      throw new AppError(
        'Export job not found',
        404,
        'EXPORT_NOT_FOUND'
      );
    }

    ok(res, row);
  })
);

// Download completed export
exportsRouter.get(
  '/:id/download',
  asyncHandler(async (req, res) => {
    const row = await prisma.exportJob.findFirst({
      where: {
        id: routeParam(req, 'id'),
        organisationId: req.auth!.organisationId,
        requestedById: req.auth!.userId,
        status: 'COMPLETED',
      },
    });

    if (!row || !row.objectKey) {
      throw new AppError(
        'Completed export not found',
        404,
        'EXPORT_NOT_FOUND'
      );
    }

    const object = await s3.send(
      new GetObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: row.objectKey,
      })
    );

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="inspection-export-${row.id}.csv"`
    );

    if (object.Body) {
      for await (const chunk of object.Body as any) {
        res.write(chunk);
      }
    }

    res.end();
  })
);
