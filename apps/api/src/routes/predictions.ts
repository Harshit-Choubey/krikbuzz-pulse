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

      if (locked.status !== 'LIVE') {
        throw new AppError(409, 'CONFLICT', 'Predictions are locked while match is not live');
      }

      const openOver = getNextUnstartedOver(locked.legal_balls);
      if (openOver > MAX_OVERS) {
        throw new AppError(409, 'CONFLICT', 'No unstarted overs remain in this innings');
      }

      if (innings !== locked.innings || over !== openOver) {
        throw new AppError(
          409,
          'CONFLICT',
          `Only innings ${locked.innings} over ${openOver} is open for predictions`,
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

    // Try fast Redis ZSET read first; fall back to Postgres aggregation
    if (redis.status === 'ready') {
      const raw = await redis.zrevrange(leaderboardZsetKey(matchId), 0, 19, 'WITHSCORES');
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
          .map((entry, idx) => ({ ...entry, rank: idx + 1 }));

        res.json({ leaderboard: entries });
        return;
      }
    }

    const entries = await getTopLeaderboard(matchId, 20);
    res.json({ leaderboard: entries });
  } catch (err) {
    next(err);
  }
});

