
import { Queue } from 'bullmq';
import { redis } from '../config/redis.config';

export const pdfQueue = redis
  ? new Queue('pdf-processing', { connection: redis })
  : null;

export const exportQueue = redis
  ? new Queue('csv-export', { connection: redis })
  : null;

export const webhookQueue = redis
  ? new Queue('webhook-delivery', { connection: redis })
  : null;
