import type {
  BallFacts,
  ExtraType,
  LeaderboardEntry,
  MatchStatus,
  PredictionBucket,
  ScoreSnapshot,
  WicketType,
} from '@krikbuzz-pulse/shared';
import type { Ball, Match, Prisma } from '@prisma/client';
import { prisma } from '../db/prisma.js';
import { redis } from '../db/redis.js';
import { wsReplayCacheTotal } from '../config/metrics.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  cacheBall,
  getCachedBallsSince,
  leaderboardZsetKey,
  publishMatchEvent,
} from './ballCache.js';
import { generateCommentaryAsync, generateInningsSummaryAsync } from './ai.js';
import {
  applyBall,
  buildScorecard,
  computeRequiredRunRate,
  computeRunRate,
  computeWinProbabilityHome,
  formatOvers,
  scorePrediction,
  type DeliveryInput,
  type MatchEngineState,
} from './scoring.js';

interface LockedMatchRow {
  id: string;
  home_team: string;
  away_team: string;
  home_squad: string[];
  away_squad: string[];
  status: MatchStatus;
  game_no: number;
  innings: number;
  runs: number;
  wickets: number;
  legal_balls: number;
  target: number | null;
  last_seq: number;
  striker: string;
  non_striker: string;
  bowler: string;
  is_free_hit: boolean;
}

export function buildTemplateCommentary(params: {
  striker: string;
  bowler: string;
  runsBatter: number;
  extraType: ExtraType | null;
  extraRuns: number;
  wicketType: WicketType | null;
}): string {
  const { striker, bowler, runsBatter, extraType, extraRuns, wicketType } = params;
  if (wicketType) {
    return `WICKET! ${striker} is ${wicketType.toLowerCase().replace('_', ' ')} off ${bowler}.`;
  }
  if (extraType === 'WIDE') {
    return `Wide ball from ${bowler}, ${extraRuns} extra to the batting side.`;
  }
  if (extraType === 'NO_BALL') {
    return `No-ball by ${bowler}! ${runsBatter > 0 ? `${striker} takes ${runsBatter}, ` : ''}free hit coming up.`;
  }
  if (extraType === 'BYE' || extraType === 'LEG_BYE') {
    return `${extraRuns} ${extraType.toLowerCase().replace('_', '-')} taken off ${bowler}.`;
  }
  if (runsBatter === 6) return `SIX! ${striker} launches ${bowler} over the ropes!`;
  if (runsBatter === 4) return `FOUR! Crisp boundary by ${striker} off ${bowler}.`;
  if (runsBatter === 0) return `Dot ball, tidy delivery from ${bowler} to ${striker}.`;
  return `${striker} works ${bowler} for ${runsBatter} run${runsBatter > 1 ? 's' : ''}.`;
}

export function toScoreSnapshot(m: {
  id: string;
  gameNo: number;
  innings: number;
  status: MatchStatus;
  runs: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  lastSeq: number;
  striker: string;
  nonStriker: string;
  bowler: string;
}): ScoreSnapshot {
  const innings = (m.innings === 2 ? 2 : 1) as 1 | 2;
  return {
    matchId: m.id,
    gameNo: m.gameNo,
    innings,
    status: m.status,
    runs: m.runs,
    wickets: m.wickets,
    legalBalls: m.legalBalls,
    oversDisplay: formatOvers(m.legalBalls),
    runRate: computeRunRate(m.runs, m.legalBalls),
    requiredRunRate: computeRequiredRunRate(m.target, m.runs, m.legalBalls),
    target: m.target,
    lastSeq: m.lastSeq,
    striker: m.striker,
    nonStriker: m.nonStriker,
    bowler: m.bowler,
    winProbabilityHome: computeWinProbabilityHome({
      innings,
      runs: m.runs,
      wickets: m.wickets,
      legalBalls: m.legalBalls,
      target: m.target,
    }),
  };
}

export function toBallFacts(b: Ball): BallFacts {
  return {
    matchId: b.matchId,
    seq: b.seq,
    gameNo: b.gameNo,
    innings: (b.innings === 2 ? 2 : 1) as 1 | 2,
    overNo: b.overNo,
    ballInOver: b.ballInOver,
    striker: b.striker,
    nonStriker: b.nonStriker,
    bowler: b.bowler,
    runsBatter: b.runsBatter,
    extraType: b.extraType as ExtraType | null,
    extraRuns: b.extraRuns,
    isLegal: b.isLegal,
    isFreeHit: b.isFreeHit,
    wicketType: b.wicketType as WicketType | null,
    playerOut: b.playerOut,
    commentary: b.commentary,
    createdAt: b.createdAt.toISOString(),
  };
}

export async function listMatches(): Promise<ScoreSnapshot[]> {
  const matches = await prisma.match.findMany({ orderBy: { id: 'asc' } });
  return matches.map((m: Match) => toScoreSnapshot(m));
}

export async function getMatchDetails(matchId: string) {
  const match = await prisma.match.findUnique({ where: { id: matchId } });
  if (!match) {
    throw new AppError(404, 'NOT_FOUND', `Match '${matchId}' not found`);
  }

  const gameBalls = await prisma.ball.findMany({
    where: { matchId, gameNo: match.gameNo },
    orderBy: { seq: 'asc' },
  });
  const ballFacts = gameBalls.map(toBallFacts);

  return {
    match: toScoreSnapshot(match),
    homeTeam: match.homeTeam,
    awayTeam: match.awayTeam,
    scorecard: {
      innings1: buildScorecard(ballFacts, 1),
      innings2: buildScorecard(ballFacts, 2),
    },
  };
}

export async function getBallsSince(
  matchId: string,
  sinceSeq: number,
): Promise<BallFacts[]> {
  const cached = await getCachedBallsSince(matchId, sinceSeq);
  if (cached.coversFromCache) {
    wsReplayCacheTotal.inc({ result: 'hit' });
    return cached.balls;
  }

  wsReplayCacheTotal.inc({ result: 'miss' });

  const rows = await prisma.ball.findMany({
    where: { matchId, seq: { gt: sinceSeq } },
    orderBy: { seq: 'asc' },
  });
  return rows.map(toBallFacts);
}

export interface CommitBallOptions {
  expectedSeq?: number;
  commentary?: string;
}

export interface CommitBallResult {
  ball: BallFacts;
  score: ScoreSnapshot;
  overCompleted: boolean;
  inningsCompleted: boolean;
}

export async function commitBall(
  matchId: string,
  delivery: DeliveryInput,
  options: CommitBallOptions = {},
): Promise<CommitBallResult> {
  const txResult = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const rows = await tx.$queryRaw<LockedMatchRow[]>`
      SELECT id, home_team, away_team, home_squad, away_squad, status, game_no,
             innings, runs, wickets, legal_balls, target, last_seq,
             striker, non_striker, bowler, is_free_hit
      FROM matches
      WHERE id = ${matchId}
      FOR UPDATE
    `;
    const locked = rows[0];
    if (!locked) {
      throw new AppError(404, 'NOT_FOUND', `Match '${matchId}' not found`);
    }

    if (options.expectedSeq !== undefined && locked.last_seq !== options.expectedSeq) {
      throw new AppError(
        409,
        'CONFLICT',
        `Expected seq ${options.expectedSeq}, but match is at ${locked.last_seq}`,
      );
    }

    let gameNo = locked.game_no;
    let state: MatchEngineState = {
      innings: (locked.innings === 2 ? 2 : 1) as 1 | 2,
      status: locked.status,
      runs: locked.runs,
      wickets: locked.wickets,
      legalBalls: locked.legal_balls,
      target: locked.target,
      striker: locked.striker,
      nonStriker: locked.non_striker,
      bowler: locked.bowler,
      isFreeHit: locked.is_free_hit,
    };

    const homeSquad = Array.isArray(locked.home_squad) ? locked.home_squad : [];
    const awaySquad = Array.isArray(locked.away_squad) ? locked.away_squad : [];

    // Advance innings or restart demo loop while keeping seq strictly monotonic
    if (state.status === 'INNINGS_BREAK') {
      state = {
        innings: 2,
        status: 'LIVE',
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        target: state.runs + 1,
        striker: awaySquad[0] ?? 'Batter 1',
        nonStriker: awaySquad[1] ?? 'Batter 2',
        bowler: homeSquad[8] ?? homeSquad[0] ?? 'Bowler 1',
        isFreeHit: false,
      };
    } else if (state.status === 'COMPLETED') {
      gameNo += 1;
      state = {
        innings: 1,
        status: 'LIVE',
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        target: null,
        striker: homeSquad[0] ?? 'Batter 1',
        nonStriker: homeSquad[1] ?? 'Batter 2',
        bowler: awaySquad[8] ?? awaySquad[0] ?? 'Bowler 1',
        isFreeHit: false,
      };
    }

    const battingSquad = state.innings === 1 ? homeSquad : awaySquad;
    const bowlingSquad = state.innings === 1 ? awaySquad : homeSquad;

    const nextBatter =
      delivery.wicketType && !delivery.nextBatter
        ? battingSquad[Math.min(state.wickets + 2, Math.max(0, battingSquad.length - 1))]
        : delivery.nextBatter;

    const currentOverAfter = Math.floor((state.legalBalls + (delivery.extraType === 'WIDE' || delivery.extraType === 'NO_BALL' ? 0 : 1)) / 6);
    const nextBowler =
      delivery.nextBowler ??
      bowlingSquad[8 + (currentOverAfter % Math.max(1, bowlingSquad.length - 8))] ??
      bowlingSquad[0];

    const applied = applyBall(state, {
      ...delivery,
      nextBatter,
      nextBowler,
    });

    const nextSeq = locked.last_seq + 1;
    const commentary =
      options.commentary ??
      buildTemplateCommentary({
        striker: state.striker,
        bowler: state.bowler,
        runsBatter: delivery.runsBatter,
        extraType: delivery.extraType,
        extraRuns: delivery.extraRuns,
        wicketType: delivery.wicketType,
      });

    const createdBall = await tx.ball.create({
      data: {
        matchId,
        seq: nextSeq,
        gameNo,
        innings: state.innings,
        overNo: applied.overNo,
        ballInOver: applied.ballInOver,
        striker: state.striker,
        nonStriker: state.nonStriker,
        bowler: state.bowler,
        runsBatter: delivery.runsBatter,
        extraType: delivery.extraType,
        extraRuns: delivery.extraRuns,
        isLegal: applied.isLegal,
        isFreeHit: applied.nextState.isFreeHit,
        wicketType: delivery.wicketType,
        playerOut: delivery.wicketType ? (delivery.playerOut ?? state.striker) : null,
        commentary,
      },
    });

    const updatedMatch = await tx.match.update({
      where: { id: matchId },
      data: {
        status: applied.nextState.status,
        gameNo,
        innings: applied.nextState.innings,
        runs: applied.nextState.runs,
        wickets: applied.nextState.wickets,
        legalBalls: applied.nextState.legalBalls,
        target: applied.nextState.target,
        lastSeq: nextSeq,
        striker: applied.nextState.striker,
        nonStriker: applied.nextState.nonStriker,
        bowler: applied.nextState.bowler,
        isFreeHit: applied.nextState.isFreeHit,
      },
    });

    const pointDeltas: Array<{ userId: string; points: number }> = [];

    if (applied.overCompleted) {
      const overBalls = await tx.ball.findMany({
        where: { matchId, gameNo, innings: state.innings, overNo: applied.overNo },
        select: { runsBatter: true, extraRuns: true },
      });
      const overRuns = overBalls.reduce(
        (sum: number, b: { runsBatter: number; extraRuns: number }) =>
          sum + b.runsBatter + b.extraRuns,
        0,
      );

      const openPreds = await tx.prediction.findMany({
        where: {
          matchId,
          gameNo,
          innings: state.innings,
          over: applied.overNo,
          status: 'OPEN',
        },
      });

      const now = new Date();
      for (const pred of openPreds) {
        const pts = scorePrediction(pred.bucket as PredictionBucket, overRuns);
        const updated = await tx.prediction.updateMany({
          where: { id: pred.id, status: 'OPEN' },
          data: { status: 'SETTLED', points: pts, settledAt: now },
        });
        if (updated.count > 0 && pts > 0) {
          pointDeltas.push({ userId: pred.userId, points: pts });
        }
      }
    } else if (applied.inningsCompleted) {
      await tx.prediction.updateMany({
        where: {
          matchId,
          gameNo,
          innings: state.innings,
          over: applied.overNo,
          status: 'OPEN',
        },
        data: { status: 'VOIDED', settledAt: new Date() },
      });
    }

    return {
      ball: toBallFacts(createdBall),
      score: toScoreSnapshot(updatedMatch),
      overCompleted: applied.overCompleted,
      inningsCompleted: applied.inningsCompleted,
      pointDeltas,
    };
  });

  // Strictly post-commit: update cache, leaderboard, and publish to Redis Pub/Sub
  await cacheBall(matchId, txResult.ball);

  if (txResult.pointDeltas.length > 0) {
    const lbKey = leaderboardZsetKey(matchId);
    const pipe = redis.multi();
    for (const d of txResult.pointDeltas) {
      pipe.zincrby(lbKey, d.points, d.userId);
    }
    await pipe.exec();

    const entries = await getTopLeaderboard(matchId, 10);
    await publishMatchEvent(matchId, {
      type: 'leaderboard',
      entries,
      serverTs: Date.now(),
    });
  }

  await publishMatchEvent(matchId, {
    type: 'ball',
    seq: txResult.ball.seq,
    ball: txResult.ball,
    score: txResult.score,
    serverTs: Date.now(),
  });

  // Strictly fire-and-forget after ball broadcast
  void generateCommentaryAsync(txResult.ball);
  if (txResult.inningsCompleted) {
    void generateInningsSummaryAsync(
      matchId,
      txResult.ball.gameNo,
      txResult.ball.innings,
    );
  }

  return {
    ball: txResult.ball,
    score: txResult.score,
    overCompleted: txResult.overCompleted,
    inningsCompleted: txResult.inningsCompleted,
  };
}

export async function getTopLeaderboard(
  matchId: string,
  limit = 20,
): Promise<LeaderboardEntry[]> {
  const grouped = await prisma.prediction.groupBy({
    by: ['userId'],
    where: { matchId, status: 'SETTLED' },
    _sum: { points: true },
    orderBy: [{ _sum: { points: 'desc' } }, { userId: 'asc' }],
    take: limit,
  });

  if (grouped.length === 0) return [];

  const users = await prisma.user.findMany({
    where: { id: { in: grouped.map((g) => g.userId) } },
    select: { id: true, name: true },
  });
  const nameMap = new Map(users.map((u) => [u.id, u.name]));

  return grouped.map((g, idx) => ({
    userId: g.userId,
    name: nameMap.get(g.userId) ?? 'Fan',
    points: g._sum.points ?? 0,
    rank: idx + 1,
  }));
}

