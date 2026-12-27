import * as webpush from 'web-push';
import type { BallFacts } from '@krikbuzz-pulse/shared';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { prisma } from '../db/prisma.js';
import { redis } from '../db/redis.js';

const PUSH_COOLDOWN_SEC = 15;

export function isPushEnabled(): boolean {
  return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

if (isPushEnabled()) {
  webpush.setVapidDetails(
    env.VAPID_SUBJECT,
    env.VAPID_PUBLIC_KEY,
    env.VAPID_PRIVATE_KEY,
  );
}

export async function sendWicketPushIfLeader(
  matchId: string,
  ball: BallFacts,
): Promise<void> {
  if (!isPushEnabled() || !ball.wicketType) return;

  try {
    if (redis.status === 'ready') {
      const ok = await redis.set(
        `push:cooldown:${matchId}`,
        '1',
        'EX',
        PUSH_COOLDOWN_SEC,
        'NX',
      );
      if (ok !== 'OK') return;
    }

    const subs = await prisma.pushSubscription.findMany();
    if (subs.length === 0) return;

    const payload = JSON.stringify({
      title: `WICKET! ${ball.playerOut ?? ball.striker} out`,
      body: `${ball.wicketType.toLowerCase().replace('_', ' ')} off ${ball.bowler} (${ball.overNo - 1}.${ball.ballInOver} ov)`,
    });

    await Promise.allSettled(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: sub.keys as { p256dh: string; auth: string },
            },
            payload,
          );
        } catch (err: unknown) {
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            await prisma.pushSubscription.deleteMany({
              where: { endpoint: sub.endpoint },
            });
          }
        }
      }),
    );
  } catch (err) {
    logger.warn({ err, matchId }, 'Wicket push broadcast failed');
  }
}

