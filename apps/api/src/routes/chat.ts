import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import { createChatSchema, type ChatMessageDTO } from '@krikbuzz-pulse/shared';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { prisma } from '../db/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { chatRateLimiter } from '../middleware/rateLimiter.js';
import { publishMatchEvent } from '../services/ballCache.js';

export const chatRouter = Router();

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF]/g;

const BANNED_TERMS: readonly string[] = [
  'fuck',
  'fucking',
  'fucker',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'cunt',
  'dick',
  'slut',
  'whore',
  'retard',
  'faggot',
  'nigger',
  'madarchod',
  'behenchod',
  'bhenchod',
  'bhosdike',
  'bhosdi',
  'chutiya',
  'chutiye',
  'harami',
  'kamina',
  'kamine',
  'gandu',
  'gaand',
  'randi',
  'lauda',
  'loda',
  'lund',
  'teri maa',
  'mc',
  'bc',
  'bsdk',
  'bkl',
];

export function normalizeForModeration(input: string): string {
  return input
    .normalize('NFKC')
    .replace(ZERO_WIDTH_RE, '')
    .toLowerCase()
    .replace(/[@4]/g, 'a')
    .replace(/[3]/g, 'e')
    .replace(/[!1|]/g, 'i')
    .replace(/[0]/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/[7]/g, 't')
    .replace(/[*_.\-]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function containsAbuse(input: string): boolean {
  const normalized = normalizeForModeration(input);
  const compact = normalized.replace(/\s+/g, '');
  const tokens = normalized.split(' ');

  for (const term of BANNED_TERMS) {
    if (term.length <= 4 && !term.includes(' ')) {
      if (tokens.includes(term)) return true;
    } else {
      const compactTerm = term.replace(/\s+/g, '');
      if (normalized.includes(term) || compact.includes(compactTerm)) {
        return true;
      }
    }
  }
  return false;
}

async function checkLlmModeration(text: string): Promise<boolean> {
  if (!env.LLM_API_KEY) return true;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);

  try {
    if (env.LLM_PROVIDER === 'groq') {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${env.LLM_API_KEY}`,
        },
        body: JSON.stringify({
          model: 'llama-3.1-8b-instant',
          temperature: 0,
          max_tokens: 10,
          messages: [
            {
              role: 'system',
              content:
                'Reply only ALLOW or BLOCK. BLOCK if the cricket fan chat message contains hate speech, slurs, severe profanity, threats, or harassment in English or Hinglish.',
            },
            { role: 'user', content: text },
          ],
        }),
        signal: controller.signal,
      });
      if (!res.ok) return true;
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const verdict = data.choices?.[0]?.message?.content?.trim().toUpperCase() ?? '';
      return !verdict.startsWith('BLOCK');
    }

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(env.LLM_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Reply only ALLOW or BLOCK. BLOCK if this cricket fan chat message contains hate speech, slurs, severe profanity, threats, or harassment in English or Hinglish:\n"${text}"`,
                },
              ],
            },
          ],
          generationConfig: { temperature: 0, maxOutputTokens: 8 },
        }),
        signal: controller.signal,
      },
    );
    if (!res.ok) return true;
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const verdict =
      data.candidates?.[0]?.content?.parts?.[0]?.text?.trim().toUpperCase() ?? '';
    return !verdict.startsWith('BLOCK');
  } catch (err) {
    logger.warn({ err }, 'LLM chat moderation timed out or failed; falling back to local filter');
    return true;
  } finally {
    clearTimeout(timeout);
  }
}

function validateChatBody(req: Request, _res: Response, next: NextFunction): void {
  try {
    req.body = createChatSchema.parse(req.body);
    next();
  } catch (err) {
    next(err);
  }
}

chatRouter.get('/matches/:id/chat', async (req, res, next) => {
  try {
    const matchId = String(req.params.id ?? '');
    const rows = await prisma.chatMessage.findMany({
      where: { matchId },
      orderBy: { id: 'desc' },
      take: 50,
      include: { user: { select: { name: true } } },
    });

    const messages: ChatMessageDTO[] = rows.reverse().map((r) => ({
      id: r.id,
      matchId: r.matchId,
      userId: r.userId,
      name: r.user.name,
      text: r.text,
      createdAt: r.createdAt.toISOString(),
    }));

    res.json({ messages });
  } catch (err) {
    next(err);
  }
});

chatRouter.post(
  '/matches/:id/chat',
  requireAuth,
  validateChatBody,
  chatRateLimiter,
  async (req, res, next) => {
    try {
      const matchId = String(req.params.id ?? '');
      const user = req.user!;
      const rawText = (req.body as { text: string }).text
        .replace(ZERO_WIDTH_RE, '')
        .trim();

      if (containsAbuse(rawText)) {
        throw new AppError(422, 'UNPROCESSABLE_ENTITY', 'Message blocked by moderation policy');
      }

      const llmAllowed = await checkLlmModeration(rawText);
      if (!llmAllowed) {
        throw new AppError(422, 'UNPROCESSABLE_ENTITY', 'Message blocked by AI moderation');
      }

      const matchExists = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
      if (!matchExists) {
        throw new AppError(404, 'NOT_FOUND', `Match '${matchId}' not found`);
      }

      const saved = await prisma.chatMessage.create({
        data: {
          matchId,
          userId: user.id,
          text: rawText,
        },
      });

      const dto: ChatMessageDTO = {
        id: saved.id,
        matchId: saved.matchId,
        userId: saved.userId,
        name: user.name,
        text: saved.text,
        createdAt: saved.createdAt.toISOString(),
      };

      await publishMatchEvent(matchId, {
        type: 'chat',
        message: dto,
        serverTs: Date.now(),
      });

      res.status(201).json({ message: dto });
    } catch (err) {
      next(err);
    }
  },
);
