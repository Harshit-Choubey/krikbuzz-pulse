import { Router } from 'express';
import { prisma } from '../db/prisma.js';
import { redis } from '../db/redis.js';

export const healthRouter = Router();

healthRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

healthRouter.get('/ready', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    const pong = await redis.ping();
    if (pong !== 'PONG') {
      res.status(503).json({
        error: { code: 'INTERNAL_ERROR', message: 'Redis not ready' },
      });
      return;
    }
    res.json({ status: 'ready', db: 'ok', redis: 'ok' });
  } catch (err) {
    res.status(503).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : 'Dependencies not ready',
      },
    });
  }
});

