
import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import jwt from 'jsonwebtoken';

import { redis } from '../config/redis.config';
import { env } from '../config/env.config';
import { logger } from '../logger/logger';

export async function attachSocketServer(server: HttpServer) {
  const io = new Server(server, {
    cors: {
      origin: env.CORS_ORIGIN_LIST,
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  // Use Redis adapter only when Redis is enabled.
  if (redis) {
    const pub = redis.duplicate();
    const sub = redis.duplicate();

    try {
      await Promise.all([pub.connect(), sub.connect()]);
      io.adapter(createAdapter(pub, sub));

      logger.info('Socket.IO Redis adapter attached');
    } catch (error) {
      pub.disconnect();
      sub.disconnect();
      throw error;
    }
  } else {
    logger.info('Socket.IO running without Redis adapter (local mode)');
  }

  // Socket authentication
  io.use((socket, next) => {
    try {
      const token =
        socket.handshake.auth?.token ||
        socket.handshake.headers.authorization?.replace(/^Bearer\s+/, '');

      if (!token) {
        return next(new Error('Authentication required'));
      }

      const payload = jwt.verify(
        token,
        env.JWT_ACCESS_SECRET
      ) as any;

      if (
        payload.type !== 'access' ||
        !payload.org ||
        !payload.sub
      ) {
        return next(new Error('Invalid token'));
      }

      socket.data.user = {
        id: payload.sub,
        organisationId: payload.org,
        role: payload.role,
      };

      next();
    } catch {
      return next(new Error('Invalid or expired token'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;

    socket.join(`org:${user.organisationId}`);
    socket.join(`user:${user.id}`);

    socket.on('inspection:watch', async (inspectionId: string) => {
      if (typeof inspectionId !== 'string' || inspectionId.length > 40) {
        return;
      }

      const inspectionRoom =
        `inspection:${user.organisationId}:${inspectionId}`;

      await socket.join(inspectionRoom);

      const sockets = await io.in(inspectionRoom).fetchSockets();

      const viewers = [
        ...new Set(
          sockets
            .map((s) => (s.data.user as any)?.id)
            .filter(Boolean)
        ),
      ];

      io.to(inspectionRoom).emit('inspection:viewers', {
        inspectionId,
        viewers,
      });
    });

    socket.on('inspection:unwatch', async (inspectionId: string) => {
      if (typeof inspectionId !== 'string' || inspectionId.length > 40) {
        return;
      }

      const inspectionRoom =
        `inspection:${user.organisationId}:${inspectionId}`;

      await socket.leave(inspectionRoom);

      const sockets = await io.in(inspectionRoom).fetchSockets();

      const viewers = [
        ...new Set(
          sockets
            .map((s) => (s.data.user as any)?.id)
            .filter(Boolean)
        ),
      ];

      io.to(inspectionRoom).emit('inspection:viewers', {
        inspectionId,
        viewers,
      });
    });

    socket.on('disconnect', () => {
      logger.debug(
        { userId: user.id },
        'Socket disconnected'
      );
    });
  });

  return io;
}
