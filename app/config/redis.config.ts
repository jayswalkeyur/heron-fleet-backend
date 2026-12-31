
import Redis from 'ioredis';
import { env } from './env.config';
import { logger } from '../logger/logger';

export const redis: Redis | null = env.REDIS_ENABLED
  ? new Redis({
      host: env.REDIS_HOST,
      port: env.REDIS_PORT,
      ...(env.REDIS_PASSWORD ? { password: env.REDIS_PASSWORD } : {}),
      lazyConnect: true,
      maxRetriesPerRequest: null,
      retryStrategy: (attempt) => Math.min(attempt * 250, 3000),
    })
  : null;

redis?.on('error', (error) => {
  logger.warn({ err: error }, 'Redis connection error');
});

export async function checkRedisHealth(): Promise<boolean> {
  if (!redis) return false;

  try {
    if (redis.status === 'wait' || redis.status === 'end') {
      await redis.connect();
    }

    return (await redis.ping()) === 'PONG';
  } catch (error) {
    logger.warn({ err: error }, 'Redis health check failed');
    return false;
  }
}

export async function disconnectRedis(): Promise<void> {
  if (!redis || redis.status === 'end') return;

  await redis.quit().catch(() => redis.disconnect());
}
