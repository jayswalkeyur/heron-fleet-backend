
import { createServer } from 'node:http';
import { app } from './app';
import { env } from './config/env.config';
import {
  connectDatabase,
  disconnectDatabase,
} from './config/database.config';
import { logger } from './logger/logger';
import {
  redis,
  disconnectRedis,
} from './config/redis.config';
import { s3 } from './config/storage.config';
import { attachSocketServer } from './sockets/socket.server';
import { setSocketServer } from './sockets/socket.instance';

async function bootstrap(): Promise<void> {
  await connectDatabase();

  const server = createServer(app);

  const io = await attachSocketServer(server);
  setSocketServer(io);

  server.listen(env.PORT, '0.0.0.0', () => {
    logger.info(
      {
        port: env.PORT,
        environment: env.NODE_ENV,
        redisEnabled: env.REDIS_ENABLED,
      },
      'Heron Fleet API started'
    );
  });

  let shuttingDown = false;

  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;

    logger.info({ signal }, 'Graceful shutdown started');

    const forceExit = setTimeout(() => {
      logger.error('Graceful shutdown timed out');
      process.exit(1);
    }, 10000);

    forceExit.unref();

    io.close(() => {
      server.close(async () => {
        try {
          await Promise.all([
            disconnectDatabase(),
            disconnectRedis(),
            Promise.resolve(s3.destroy()),
          ]);

          clearTimeout(forceExit);

          logger.info('Heron Fleet API stopped successfully');
          process.exit(0);
        } catch (error) {
          logger.error({ err: error }, 'Shutdown error');
          process.exit(1);
        }
      });
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

bootstrap().catch((error: unknown) => {
  logger.fatal({ err: error }, 'Failed to start Heron Fleet API');
  process.exit(1);
});
