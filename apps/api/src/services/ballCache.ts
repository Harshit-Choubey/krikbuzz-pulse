import type { BallFacts, WsServerEvent } from '@krikbuzz-pulse/shared';
import { redis } from '../db/redis.js';

const MAX_CACHED_BALLS = 400;

export function ballsZsetKey(matchId: string): string {
  return `match:${matchId}:balls`;
}

export function matchChannel(matchId: string): string {
  return `match:${matchId}:events`;
}

export function leaderboardZsetKey(matchId: string): string {
  return `match:${matchId}:leaderboard`;
}

export async function cacheBall(matchId: string, ball: BallFacts): Promise<void> {
  const key = ballsZsetKey(matchId);
  const serialized = JSON.stringify(ball);
  await redis
    .multi()
    .zadd(key, ball.seq, serialized)
    .zremrangebyrank(key, 0, -(MAX_CACHED_BALLS + 1))
    .exec();
}

export interface CachedBallsResult {
  balls: BallFacts[];
  coversFromCache: boolean;
}

export async function getCachedBallsSince(
  matchId: string,
  sinceSeq: number,
): Promise<CachedBallsResult> {
  const key = ballsZsetKey(matchId);
  const earliestRaw = await redis.zrange(key, 0, 0, 'WITHSCORES');

  if (earliestRaw.length < 2) {
    return { balls: [], coversFromCache: false };
  }

  const earliestSeq = Number(earliestRaw[1]);
  // Cache covers `sinceSeq + 1` onward if earliest cached seq <= sinceSeq + 1
  if (Number.isNaN(earliestSeq) || earliestSeq > sinceSeq + 1) {
    return { balls: [], coversFromCache: false };
  }

  const rawItems = await redis.zrangebyscore(key, sinceSeq + 1, '+inf');
  const balls = rawItems.map((item) => JSON.parse(item) as BallFacts);
  return { balls, coversFromCache: true };
}

export async function publishMatchEvent(
  matchId: string,
  event: WsServerEvent,
): Promise<void> {
  await redis.publish(matchChannel(matchId), JSON.stringify(event));
}
