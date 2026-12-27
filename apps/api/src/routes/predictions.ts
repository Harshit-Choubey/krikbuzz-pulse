import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { createPredictionSchema, type MatchStatus } from '@krikbuzz-pulse/shared';
import { prisma } from '../db/prisma.js';
import { redis } from '../db/redis.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { leaderboardZsetKey } from '../services/ballCache.js';
import { getTopLeaderboard } from '../services/matchEngine.js';
import { MAX_OVERS } from '../services/scoring.js';

export const predictionsRouter = Router();

interface LockedMatchForPrediction {
  id: string;
  status: MatchStatus;
  game_no: number;
  innings: number;
  legal_balls: number;
}

export function getNextUnstartedOver(legalBalls: number): number {
  return Math.floor(legalBalls / 6) + 1 + (legalBalls % 6 === 0 ? 0 : 1);
}

export function getOpenPredictionWindow(
  status: MatchStatus,
  innings: number,
  legalBalls: number,
): { innings: 1 | 2; over: number } | null {
  if (status === 'COMPLETED') return null;
  if (status === 'INNINGS_BREAK') {
    return { innings: 2, over: 1 };
  }
  const openOver = getNextUnstartedOver(legalBalls);
  if (openOver > MAX_OVERS) return null;
  return { innings: (innings === 2 ? 2 : 1) as 1 | 2, over: openOver };
}

predictionsRouter.post('/matches/:id/predictions', requireAuth, async (req, res, next) => {
  try {
    const matchId = String(req.params.id ?? '');
    const userId = req.user!.id;
    const { innings, over, bucket } = createPredictionSchema.parse(req.body);

    const created = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const rows = await tx.$queryRaw<LockedMatchForPrediction[]>`
        SELECT id, status, game_no, innings, legal_balls
        FROM matches
        WHERE id = ${matchId}
        FOR UPDATE
      `;
      const locked = rows[0];
      if (!locked) {
        throw new AppError(404, 'NOT_FOUND', `Match '${matchId}' not found`);
      }

      const openWindow = getOpenPredictionWindow(
        locked.status,
        locked.innings,
        locked.legal_balls,
      );
      if (!openWindow) {
        throw new AppError(409, 'CONFLICT', 'No unstarted overs remain for predictions');
      }

      if (innings !== openWindow.innings || over !== openWindow.over) {
        throw new AppError(
          409,
          'CONFLICT',
          `Only innings ${openWindow.innings} over ${openWindow.over} is open for predictions`,
        );
      }

      return tx.prediction.create({
        data: {
          userId,
          matchId,
          gameNo: locked.game_no,
          innings,
          over,
          bucket,
          status: 'OPEN',
        },
        select: {
          id: true,
          matchId: true,
          gameNo: true,
          innings: true,
          over: true,
          bucket: true,
          status: true,
          points: true,
          createdAt: true,
        },
      });
    });

    res.status(201).json({ prediction: created });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      next(new AppError(409, 'CONFLICT', 'Prediction already submitted for this over'));
      return;
    }
    next(err);
  }
});

predictionsRouter.get('/matches/:id/predictions/me', requireAuth, async (req, res, next) => {
  try {
    const matchId = String(req.params.id ?? '');
    const userId = req.user!.id;

    const predictions = await prisma.prediction.findMany({
      where: { matchId, userId },
      orderBy: [{ gameNo: 'desc' }, { innings: 'desc' }, { over: 'desc' }],
      select: {
        id: true,
        matchId: true,
        gameNo: true,
        innings: true,
        over: true,
        bucket: true,
        status: true,
        points: true,
        createdAt: true,
        settledAt: true,
      },
    });

    res.json({ predictions });
  } catch (err) {
    next(err);
  }
});

predictionsRouter.get('/matches/:id/leaderboard', async (req, res, next) => {
  try {
    const matchId = String(req.params.id ?? '');
    const matchExists = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });
    if (!matchExists) {
      throw new AppError(404, 'NOT_FOUND', `Match '${matchId}' not found`);
    }

    const lbKey = leaderboardZsetKey(matchId);
    if (redis.status === 'ready') {
      const raw = await redis.zrevrange(lbKey, 0, 49, 'WITHSCORES');
      if (raw.length >= 2) {
        const userIds: string[] = [];
        const scoreMap = new Map<string, number>();
        for (let i = 0; i < raw.length; i += 2) {
          const uid = raw[i]!;
          const pts = Number(raw[i + 1] ?? '0');
          userIds.push(uid);
          scoreMap.set(uid, pts);
        }
        const users = await prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true },
        });
        const nameMap = new Map(users.map((u) => [u.id, u.name]));
        const entries = userIds
          .map((uid) => ({
            userId: uid,
            name: nameMap.get(uid) ?? 'Fan',
            points: scoreMap.get(uid) ?? 0,
          }))
          .sort((a, b) => b.points - a.points || a.userId.localeCompare(b.userId))
          .slice(0, 20)
          .map((entry, idx) => ({ ...entry, rank: idx + 1 }));

        res.json({ leaderboard: entries });
        return;
      }
    }

    // Cache miss or Redis down: query Postgres and rehydrate Redis ZSET atomically
    const entries = await getTopLeaderboard(matchId, 20);
    if (redis.status === 'ready' && entries.length > 0) {
      const allGrouped = await prisma.prediction.groupBy({
        by: ['userId'],
        where: { matchId, status: 'SETTLED' },
        _sum: { points: true },
      });
      if (allGrouped.length > 0) {
        const tmpKey = `${lbKey}:tmp:${randomUUID()}`;
        const pipe = redis.multi();
        for (const g of allGrouped) {
          pipe.zadd(tmpKey, g._sum.points ?? 0, g.userId);
        }
        pipe.renamenx(tmpKey, lbKey);
        pipe.del(tmpKey);
        await pipe.exec();
      }
    }
    res.json({ leaderboard: entries });
  } catch (err) {
    next(err);
  }
});
