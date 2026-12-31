
import { Worker } from 'bullmq';
import { createHmac } from 'node:crypto';
import { prisma } from '../config/database.config';
import { redis } from '../config/redis.config';
import { s3 } from '../config/storage.config';
import { env } from '../config/env.config';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { decryptSecret } from '../services/crypto.service';
import { logger } from '../logger/logger';
import './pdf.worker';

const exportWorker = redis
  ? new Worker(
      'csv-export',
      async (job) => {
        const record = await prisma.exportJob.findUnique({
          where: { id: job.data.exportJobId },
        });

        if (!record) return;

        await prisma.exportJob.update({
          where: { id: record.id },
          data: { status: 'PROCESSING' },
        });

        try {
          const filters = record.filters as any;
          const where: any = { organisationId: record.organisationId };

          if (filters.status) where.status = filters.status;
          if (filters.depotId) where.depotId = filters.depotId;
          if (filters.vehicleId) where.vehicleId = filters.vehicleId;
          if (filters.inspectorId) {
            where.assignedInspectorId = filters.inspectorId;
          }

          if (filters.from || filters.to) {
            where.inspectionDate = {
              ...(filters.from ? { gte: new Date(filters.from) } : {}),
              ...(filters.to ? { lte: new Date(filters.to) } : {}),
            };
          }

          const rows = await prisma.inspection.findMany({
            where,
            include: { vehicle: true, depot: true },
            orderBy: { createdAt: 'desc' },
            take: 200000,
          });

          const columns = [
            'id',
            'status',
            'registration',
            'vehicleType',
            'depot',
            'inspectionDate',
            'inspectorName',
            'odometerValue',
            'odometerUnit',
            'defectCount',
            'highestSeverity',
            'createdAt',
          ];

          const quote = (v: any) => {
            const s =
              v === null || v === undefined
                ? ''
                : v instanceof Date
                  ? v.toISOString()
                  : String(v);

            return `"${s.replaceAll('"', '""')}"`;
          };

          const csv = [
            columns.join(','),
            ...rows.map((r:any) =>
              [
                r.id,
                r.status,
                r.vehicle.registration,
                r.vehicle.type,
                r.depot.name,
                r.inspectionDate,
                r.inspectorName,
                r.odometerValue,
                r.odometerUnit,
                r.defectCount,
                r.highestSeverity,
                r.createdAt,
              ]
                .map(quote)
                .join(',')
            ),
          ].join('\n');

          const objectKey =
            `exports/${record.organisationId}/${record.id}.csv`;

          await s3.send(
            new PutObjectCommand({
              Bucket: env.S3_BUCKET,
              Key: objectKey,
              Body: csv,
              ContentType: 'text/csv',
            })
          );

          await prisma.exportJob.update({
            where: { id: record.id },
            data: {
              status: 'COMPLETED',
              objectKey,
              completedAt: new Date(),
              expiresAt: new Date(Date.now() + 7 * 86400000),
            },
          });
        } catch (e) {
          await prisma.exportJob.update({
            where: { id: record.id },
            data: {
              status: 'FAILED',
              failureReason:
                e instanceof Error ? e.message : 'Export failed',
            },
          });

          throw e;
        }
      },
      {
        connection: redis,
        concurrency: 1,
      }
    )
  : null;

const webhookWorker = redis
  ? new Worker(
      'webhook-delivery',
      async (job) => {
        const delivery = await prisma.webhookDelivery.findUnique({
          where: { id: job.data.deliveryId },
          include: { webhook: true },
        });

        if (!delivery || !delivery.webhook.isActive) return;

        const body = JSON.stringify({
          id: delivery.id,
          event: delivery.event,
          createdAt: delivery.createdAt,
          payload: delivery.payload,
        });

        const secret = decryptSecret(delivery.webhook.secretEncrypted);

        const signature = createHmac('sha256', secret)
          .update(body)
          .digest('hex');

        let attemptRecorded = false;

        try {
          const response = await fetch(delivery.webhook.endpointUrl, {
  method: 'POST',
  redirect: 'error',
  headers: {
    'content-type': 'application/json',
    'x-heron-signature': `sha256=${signature}`,
    'x-heron-delivery': delivery.id,
  },
  body,
  signal: AbortSignal.timeout(10000),
});

          const responseBody = (await response.text()).slice(0, 4000);

          await prisma.webhookDelivery.update({
            where: { id: delivery.id },
            data: {
              responseCode: response.status,
              responseBody,
              attemptCount: { increment: 1 },
              ...(response.ok
                ? { deliveredAt: new Date(), lastError: null }
                : { lastError: `HTTP ${response.status}` }),
            },
          });

          attemptRecorded = true;

          if (!response.ok) {
            throw new Error(`Webhook returned HTTP ${response.status}`);
          }
        } catch (e) {
          if (!attemptRecorded) {
            await prisma.webhookDelivery.update({
              where: { id: delivery.id },
              data: {
                attemptCount: { increment: 1 },
                lastError:
                  e instanceof Error ? e.message : 'Delivery failed',
              },
            });
          }

          throw e;
        }
      },
      {
        connection: redis,
        concurrency: 5,
      }
    )
  : null;

exportWorker?.on('failed', (job, error) => {
  logger.error(
    { jobId: job?.id, err: error },
    'Export job failed'
  );
});

webhookWorker?.on('failed', (job, error) => {
  logger.error(
    { jobId: job?.id, err: error },
    'Webhook delivery failed'
  );
});

if (redis) {
  logger.info('Heron Fleet background workers started');
} else {
  logger.info('Heron Fleet background workers disabled (Redis unavailable)');
}
