
import { Router } from 'express';

import { checkDatabaseHealth } from '../../config/database.config';
import { checkRedisHealth } from '../../config/redis.config';
import { checkStorageHealth } from '../../config/storage.config';
import { env } from '../../config/env.config';

export const healthRouter = Router();

healthRouter.get('/live', (_req, res) => {
  res.status(200).json({
    success: true,
    data: {
      status: 'alive'
    }
  });
});

healthRouter.get('/ready', async (req, res) => {
  const [database, redis, objectStorage] =
    await Promise.all([
      checkDatabaseHealth(),
      env.REDIS_ENABLED
        ? checkRedisHealth()
        : Promise.resolve(true),
      checkStorageHealth()
    ]);

  const ready = database && redis && objectStorage;

  res.status(ready ? 200 : 503).json({
    success: ready,
    data: {
      status: ready ? 'ready' : 'not_ready',
      checks: {
        database,
        redis,
        objectStorage
      }
    },
    requestId: req.requestId
  });
});
