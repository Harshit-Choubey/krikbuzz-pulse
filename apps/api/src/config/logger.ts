import pino from 'pino';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { env } from './env.js';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : env.NODE_ENV === 'production' ? 'info' : 'debug',
  redact: ['req.headers.authorization', 'password', 'passwordHash', 'token'],
});

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      log: pino.Logger;
    }
  }
}

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const headerId = req.header('x-request-id');
  const requestId = headerId && headerId.trim().length > 0 ? headerId.trim() : randomUUID();

  req.requestId = requestId;
  req.log = logger.child({ requestId, method: req.method, path: req.path });
  res.setHeader('x-request-id', requestId);

  const start = Date.now();
  res.on('finish', () => {
    req.log.info({ statusCode: res.statusCode, durationMs: Date.now() - start }, 'request completed');
  });

  next();
}

