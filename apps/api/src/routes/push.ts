import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../db/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { isPushEnabled } from '../services/push.js';

export const pushRouter = Router();

const subscribeSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

pushRouter.get('/push/vapid-public-key', (_req, res) => {
  res.json({
    enabled: isPushEnabled(),
    publicKey: isPushEnabled() ? env.VAPID_PUBLIC_KEY : null,
  });
});

pushRouter.post('/push/subscribe', requireAuth, async (req, res, next) => {
  try {
    const { endpoint, keys } = subscribeSchema.parse(req.body);
    await prisma.pushSubscription.upsert({
      where: { endpoint },
      update: { userId: req.user!.id, keys },
      create: { userId: req.user!.id, endpoint, keys },
    });
    res.status(201).json({ subscribed: true });
  } catch (err) {
    next(err);
  }
});

