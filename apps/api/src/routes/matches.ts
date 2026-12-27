import { Router } from 'express';
import { z } from 'zod';
import { simulateBallOverrideSchema } from '@krikbuzz-pulse/shared';
import { prisma } from '../db/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  commitBall,
  getBallsSince,
  getMatchDetails,
  listMatches,
} from '../services/matchEngine.js';
import { overrideToDelivery, seededOutcome } from '../services/simulator.js';

export const matchesRouter = Router();

const sinceQuerySchema = z.object({
  since: z.coerce.number().int().nonnegative().default(0),
});

matchesRouter.get('/matches', async (_req, res, next) => {
  try {
    const matches = await listMatches();
    res.json({ matches });
  } catch (err) {
    next(err);
  }
});

matchesRouter.get('/matches/:id', async (req, res, next) => {
  try {
    const details = await getMatchDetails(req.params.id);
    res.json(details);
  } catch (err) {
    next(err);
  }
});

matchesRouter.get('/matches/:id/balls', async (req, res, next) => {
  try {
    const { since } = sinceQuerySchema.parse(req.query);
    const matchExists = await prisma.match.findUnique({
      where: { id: req.params.id },
      select: { id: true },
    });
    if (!matchExists) {
      throw new AppError(404, 'NOT_FOUND', `Match '${req.params.id}' not found`);
    }
    const balls = await getBallsSince(req.params.id, since);
    res.json({ balls });
  } catch (err) {
    next(err);
  }
});

// TODO(Phase 5.2): attach requireAuth + requireRole('admin') middleware and verify fan gets 403
matchesRouter.post('/matches/:id/simulate', async (req, res, next) => {
  try {
    const matchId = req.params.id;
    const input = simulateBallOverrideSchema.parse(req.body ?? {});
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { gameNo: true, innings: true, lastSeq: true, isFreeHit: true },
    });
    if (!match) {
      throw new AppError(404, 'NOT_FOUND', `Match '${matchId}' not found`);
    }

    const delivery = input.outcome
      ? overrideToDelivery(input.outcome, match.isFreeHit)
      : seededOutcome(match.gameNo, match.innings, match.lastSeq + 1, match.isFreeHit);

    const result = await commitBall(matchId, delivery, {
      expectedSeq: input.expectedSeq,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});
