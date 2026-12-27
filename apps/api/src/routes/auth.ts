import { Router } from 'express';
import argon2 from 'argon2';
import { Prisma } from '@prisma/client';
import { loginSchema, signupSchema } from '@krikbuzz-pulse/shared';
import { prisma } from '../db/prisma.js';
import { redis } from '../db/redis.js';
import { signAuthToken } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';

export const authRouter = Router();

const LOGIN_FAIL_WINDOW_SEC = 300;
const LOGIN_FAIL_MAX = 10;

async function checkLoginThrottle(key: string): Promise<void> {
  try {
    if (redis.status !== 'ready') return;
    const count = Number(await redis.get(key) ?? '0');
    if (count >= LOGIN_FAIL_MAX) {
      throw new AppError(429, 'RATE_LIMITED', 'Too many failed login attempts. Try again later.');
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
  }
}

async function recordLoginFailure(key: string): Promise<void> {
  try {
    if (redis.status !== 'ready') return;
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, LOGIN_FAIL_WINDOW_SEC);
    }
  } catch {
    // Non-fatal if Redis is unavailable
  }
}

async function clearLoginFailures(key: string): Promise<void> {
  try {
    if (redis.status !== 'ready') return;
    await redis.del(key);
  } catch {
    // Non-fatal
  }
}

authRouter.post('/auth/signup', async (req, res, next) => {
  try {
    const { email, password, name } = signupSchema.parse(req.body);
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

    const user = await prisma.user.create({
      data: {
        email,
        name,
        passwordHash,
        // Never trust client-supplied role
        role: 'fan',
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
      },
    });

    const token = signAuthToken(user);
    res.status(201).json({ token, user });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      next(new AppError(409, 'CONFLICT', 'Email is already registered'));
      return;
    }
    next(err);
  }
});

authRouter.post('/auth/login', async (req, res, next) => {
  try {
    const { email, password } = loginSchema.parse(req.body);
    const throttleKey = `auth:fail:${req.ip ?? 'unknown'}:${email}`;
    await checkLoginThrottle(throttleKey);

    const record = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        passwordHash: true,
      },
    });

    if (!record) {
      await recordLoginFailure(throttleKey);
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password');
    }

    const valid = await argon2.verify(record.passwordHash, password);
    if (!valid) {
      await recordLoginFailure(throttleKey);
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password');
    }

    await clearLoginFailures(throttleKey);
    const user = {
      id: record.id,
      email: record.email,
      name: record.name,
      role: record.role,
    };
    const token = signAuthToken(user);
    res.json({ token, user });
  } catch (err) {
    next(err);
  }
});
