import { Server, type Socket } from 'socket.io';
import type http from 'node:http';
import { verifyToken } from '../middleware/auth.js';
import { prisma } from '../db.js';
import { bus } from '../services/bus.js';

let io: Server | null = null;

export function initSockets(server: http.Server): Server {
  io = new Server(server, {
    cors: {
      origin: (process.env.CLIENT_ORIGIN ?? 'http://localhost:5173').split(',').map((s) => s.trim()),
      credentials: true,
    },
    maxHttpBufferSize: 1e6,
  });

  bus.register(io);

  // JWT handshake auth
  io.use((socket, next) => {
    try {
      const token =
        (socket.handshake.auth?.token as string) ||
        (socket.handshake.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
      if (!token) return next(new Error('Unauthorized'));
      const payload = verifyToken(token);
      if (payload.type !== 'access') return next(new Error('Unauthorized'));
      socket.data.userId = payload.sub;
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket: Socket) => {
    let subscribeCount = 0;
    socket.on('subscribe', async ({ projectId }: { projectId?: string }) => {
      try {
        // Cheap flood guard: a client hammering subscribe would otherwise
        // issue unbounded DB queries.
        if (++subscribeCount > 60) return;
        // Type-check the payload: a crafted object (e.g. {"$gt": ""}) must not
        // reach Prisma, where it throws inside an un-awaited promise.
        if (typeof projectId !== 'string' || !projectId) return;
        if (!/^[0-9a-fA-F-]{8,64}$/.test(projectId)) return;
        const owned = await prisma.project.findFirst({
          where: { id: projectId, userId: socket.data.userId },
          select: { id: true },
        });
        if (owned) socket.join(`project:${projectId}`);
      } catch (e) {
        console.error('[socket] subscribe failed:', e);
      }
    });

    socket.on('unsubscribe', ({ projectId }: { projectId?: string }) => {
      if (projectId && typeof projectId === 'string') socket.leave(`project:${projectId}`);
    });
  });

  return io;
}

export function getIo(): Server | null {
  return io;
}
