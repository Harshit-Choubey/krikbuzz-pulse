import { randomUUID } from 'node:crypto';
import type { SimulateBallOverrideInput } from '@krikbuzz-pulse/shared';
import { logger } from '../config/logger.js';
import { prisma } from '../db/prisma.js';
import { redis } from '../db/redis.js';
import { commitBall } from './matchEngine.js';
import { sendWicketPushIfLeader } from './push.js';
import type { DeliveryInput } from './scoring.js';

const LOCK_TTL_MS = 6000;
const TICK_INTERVAL_MS = 2500;

const RENEW_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
else
  return 0
end
`;

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

export function seededOutcome(
  gameNo: number,
  innings: number,
  seq: number,
  isFreeHit: boolean,
): DeliveryInput {
  // Deterministic 32-bit hash (Mulberry32 step)
  let h = (gameNo * 73856093) ^ (innings * 19349663) ^ (seq * 83492791);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  const roll = ((h ^ (h >>> 16)) >>> 0) % 100;

  if (roll < 32) return { runsBatter: 0, extraType: null, extraRuns: 0, wicketType: null };
  if (roll < 64) return { runsBatter: 1, extraType: null, extraRuns: 0, wicketType: null };
  if (roll < 74) return { runsBatter: 2, extraType: null, extraRuns: 0, wicketType: null };
  if (roll < 76) return { runsBatter: 3, extraType: null, extraRuns: 0, wicketType: null };
  if (roll < 88) return { runsBatter: 4, extraType: null, extraRuns: 0, wicketType: null };
  if (roll < 93) return { runsBatter: 6, extraType: null, extraRuns: 0, wicketType: null };
  if (roll < 96) return { runsBatter: 0, extraType: 'WIDE', extraRuns: 1, wicketType: null };
  if (roll < 98) return { runsBatter: 1, extraType: 'NO_BALL', extraRuns: 1, wicketType: null };

  // Wicket (only RUN_OUT allowed on a free hit)
  return {
    runsBatter: 0,
    extraType: null,
    extraRuns: 0,
    wicketType: isFreeHit ? 'RUN_OUT' : roll % 2 === 0 ? 'CAUGHT' : 'BOWLED',
  };
}

export function overrideToDelivery(
  outcome: NonNullable<SimulateBallOverrideInput['outcome']>,
  isFreeHit: boolean,
): DeliveryInput {
  switch (outcome) {
    case '0':
    case '1':
    case '2':
    case '3':
    case '4':
    case '6':
      return { runsBatter: Number(outcome), extraType: null, extraRuns: 0, wicketType: null };
    case 'WIDE':
      return { runsBatter: 0, extraType: 'WIDE', extraRuns: 1, wicketType: null };
    case 'NO_BALL':
      return { runsBatter: 0, extraType: 'NO_BALL', extraRuns: 1, wicketType: null };
    case 'WICKET':
      return {
        runsBatter: 0,
        extraType: null,
        extraRuns: 0,
        wicketType: isFreeHit ? 'RUN_OUT' : 'BOWLED',
      };
  }
}

export class MatchSimulator {
  private readonly matchId: string;
  private readonly ownerToken = randomUUID();
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(matchId = 'demo') {
    this.matchId = matchId;
  }

  private get lockKey(): string {
    return `lock:sim:${this.matchId}`;
  }

  private async tryAcquireOrRenewLock(): Promise<boolean> {
    const renewed = await redis.eval(
      RENEW_LOCK_LUA,
      1,
      this.lockKey,
      this.ownerToken,
      String(LOCK_TTL_MS),
    );
    if (Number(renewed) === 1) {
      return true;
    }

    const acquired = await redis.set(
      this.lockKey,
      this.ownerToken,
      'PX',
      LOCK_TTL_MS,
      'NX',
    );
    return acquired === 'OK';
  }

  public start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, TICK_INTERVAL_MS);
    this.timer.unref();
    logger.info({ matchId: this.matchId, ownerToken: this.ownerToken }, 'Simulator loop started');
  }

  public async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    try {
      await redis.eval(RELEASE_LOCK_LUA, 1, this.lockKey, this.ownerToken);
      logger.info({ matchId: this.matchId }, 'Simulator leader lock released');
    } catch (err) {
      logger.warn({ err, matchId: this.matchId }, 'Failed to release simulator lock');
    }
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const isLeader = await this.tryAcquireOrRenewLock();
      if (!isLeader) return;

      const match = await prisma.match.findUnique({
        where: { id: this.matchId },
        select: { gameNo: true, innings: true, lastSeq: true, isFreeHit: true },
      });
      if (!match) return;

      const delivery = seededOutcome(
        match.gameNo,
        match.innings,
        match.lastSeq + 1,
        match.isFreeHit,
      );
      const committed = await commitBall(this.matchId, delivery);
      if (committed.ball.wicketType) {
        void sendWicketPushIfLeader(this.matchId, committed.ball);
      }
    } catch (err) {
      logger.error({ err, matchId: this.matchId }, 'Simulator tick failed');
    } finally {
      this.running = false;
    }
  }
}

export const demoSimulator = new MatchSimulator('demo');

