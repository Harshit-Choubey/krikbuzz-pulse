import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { logger } from '../config/logger.js';
import { redis } from '../db/redis.js';
import { AppError } from './errorHandler.js';

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window_ms)
local count = redis.call('ZCARD', key)

if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retry_ms = window_ms
  if oldest[2] then
    retry_ms = math.max(1000, (tonumber(oldest[2]) + window_ms) - now)
  end
  return { 0, math.ceil(retry_ms / 1000) }
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window_ms)
return { 1, 0 }
`;

export interface SlidingWindowOptions {
  keyPrefix: string;
  limit: number;
  windowMs: number;
}

export function createSlidingWindowLimiter(opts: SlidingWindowOptions) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (redis.status !== 'ready') {
        next();
        return;
      }

      const actor = req.user?.id ?? req.ip ?? 'anon';
      const matchId = req.params.id ? String(req.params.id) : 'global';
      const key = `${opts.keyPrefix}:${matchId}:${actor}`;
      const now = Date.now();
      const member = `${now}:${randomUUID()}`;

      const result = (await redis.eval(
        SLIDING_WINDOW_LUA,
        1,
        key,
        String(now),
        String(opts.windowMs),
        String(opts.limit),
        member,
      )) as [number, number];

      if (Number(result[0]) === 0) {
        const retryAfter = Math.max(1, Number(result[1] ?? 1));
        res.setHeader('Retry-After', String(retryAfter));
        next(
          new AppError(
            429,
            'RATE_LIMITED',
            `Rate limit exceeded (${opts.limit} messages per ${Math.round(opts.windowMs / 1000)}s). Retry in ${retryAfter}s.`,
          ),
        );
        return;
      }

      next();
    } catch (err) {
      logger.warn({ err }, 'Rate limiter Redis error; failing open');
      next();
    }
  };
}

export const chatRateLimiter = createSlidingWindowLimiter({
  keyPrefix: 'rl:chat',
  limit: 5,
  windowMs: 10_000,
});
