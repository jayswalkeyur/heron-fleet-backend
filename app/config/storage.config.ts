import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { env } from './env.config';
import { logger } from '../logger/logger';

export const s3 = new S3Client({
  region: env.S3_REGION,
  endpoint: env.S3_ENDPOINT,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
  credentials: {
    accessKeyId: env.S3_ACCESS_KEY,
    secretAccessKey: env.S3_SECRET_KEY
  }
});

export async function checkStorageHealth(): Promise<boolean> {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET }));
    return true;
  } catch (error) {
    logger.warn({ err: error }, 'Object storage health check failed');
    return false;
  }
}
