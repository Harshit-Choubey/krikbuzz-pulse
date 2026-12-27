import { createHash } from 'node:crypto';
import type { BallFacts, WsCommentaryEvent, WsSummaryEvent } from '@krikbuzz-pulse/shared';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { llmFallbackTotal } from '../config/metrics.js';
import { prisma } from '../db/prisma.js';
import { redis } from '../db/redis.js';
import { publishMatchEvent } from './ballCache.js';
import { buildTemplateCommentary, toBallFacts } from './matchEngine.js';
import { buildScorecard } from './scoring.js';

const DAILY_LLM_BUDGET = 1500;
const LLM_TIMEOUT_MS = 4000;

async function consumeDailyBudget(): Promise<boolean> {
  if (!env.LLM_API_KEY) return false;
  try {
    if (redis.status !== 'ready') return true;
    const day = new Date().toISOString().slice(0, 10);
    const key = `ai:budget:${day}`;
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, 90_000);
    }
    if (count > DAILY_LLM_BUDGET) {
      logger.warn({ count, day }, 'Daily LLM budget exceeded; using fallback');
      return false;
    }
    return true;
  } catch {
    return true;
  }
}

async function callProviderOnce(systemPrompt: string, userPrompt: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);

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
          temperature: 0.3,
          max_tokens: 140,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return data.choices?.[0]?.message?.content?.trim() ?? null;
    }

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(env.LLM_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 140 },
        }),
        signal: controller.signal,
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function callLlmWithRetry(
  systemPrompt: string,
  userPrompt: string,
): Promise<string | null> {
  const allowed = await consumeDailyBudget();
  if (!allowed) return null;

  const first = await callProviderOnce(systemPrompt, userPrompt);
  if (first) return first;
  return callProviderOnce(systemPrompt, userPrompt);
}

export function commentaryCacheKey(ball: BallFacts): string {
  const raw = [
    ball.striker,
    ball.bowler,
    ball.runsBatter,
    ball.extraType ?? 'NONE',
    ball.extraRuns,
    ball.wicketType ?? 'NONE',
  ].join('|');
  return createHash('sha256').update(raw).digest('hex').slice(0, 32);
}

export function validateCommentary(text: string, ball: BallFacts): boolean {
  const clean = text.trim();
  if (clean.length < 8 || clean.length > 220) return false;

  // Reject any digits not matching runsBatter, extraRuns, or total ball runs
  const allowedNums = new Set<number>([
    ball.runsBatter,
    ball.extraRuns,
    ball.runsBatter + ball.extraRuns,
  ]);
  const digitMatches = clean.match(/\b\d+\b/g) ?? [];
  for (const d of digitMatches) {
    if (!allowedNums.has(Number(d))) {
      return false;
    }
  }

  // Ensure commentary references at least one of the active players' last names
  const strikerLast = ball.striker.split(' ').pop()?.toLowerCase() ?? '';
  const bowlerLast = ball.bowler.split(' ').pop()?.toLowerCase() ?? '';
  const lower = clean.toLowerCase();
  if (
    strikerLast &&
    bowlerLast &&
    !lower.includes(strikerLast) &&
    !lower.includes(bowlerLast)
  ) {
    return false;
  }

  return true;
}

export async function generateCommentaryAsync(ball: BallFacts): Promise<void> {
  try {
    const key = commentaryCacheKey(ball);
    let line: string | null = null;

    const cached = await prisma.commentaryCache.findUnique({ where: { key } });
    if (cached && validateCommentary(cached.text, ball)) {
      line = cached.text;
    } else {
      const prompt = JSON.stringify({
        striker: ball.striker,
        bowler: ball.bowler,
        runsBatter: ball.runsBatter,
        extraType: ball.extraType,
        extraRuns: ball.extraRuns,
        wicketType: ball.wicketType,
      });
      const generated = await callLlmWithRetry(
        'Write ONE concise, exciting T20 cricket commentary sentence (max 160 chars) using ONLY the provided ball facts. Do NOT mention the match total score, overs, or any number not in the facts.',
        prompt,
      );

      if (generated && validateCommentary(generated, ball)) {
        line = generated;
        await prisma.commentaryCache.upsert({
          where: { key },
          update: { text: line },
          create: { key, text: line },
        });
      }
    }

    if (!line) {
      llmFallbackTotal.inc({ feature: 'commentary' });
    }
    const finalLine =
      line ??
      buildTemplateCommentary({
        striker: ball.striker,
        bowler: ball.bowler,
        runsBatter: ball.runsBatter,
        extraType: ball.extraType,
        extraRuns: ball.extraRuns,
        wicketType: ball.wicketType,
      });

    await prisma.ball.update({
      where: { matchId_seq: { matchId: ball.matchId, seq: ball.seq } },
      data: { commentary: finalLine },
    });

    const event: WsCommentaryEvent = {
      type: 'commentary',
      ballSeq: ball.seq,
      text: finalLine,
      serverTs: Date.now(),
    };
    await publishMatchEvent(ball.matchId, event);
  } catch (err) {
    logger.warn({ err, matchId: ball.matchId, seq: ball.seq }, 'Async commentary failed');
  }
}

export async function generateInningsSummaryAsync(
  matchId: string,
  gameNo: number,
  innings: 1 | 2,
): Promise<void> {
  try {
    const rows = await prisma.ball.findMany({
      where: { matchId, gameNo, innings },
      orderBy: { seq: 'asc' },
    });
    if (rows.length === 0) return;

    const balls = rows.map(toBallFacts);
    const card = buildScorecard(balls, innings);

    const topBatter = [...card.batters].sort((a, b) => b.runs - a.runs)[0];
    const topBowler = [...card.bowlers].sort(
      (a, b) => b.wickets - a.wickets || a.runs - b.runs,
    )[0];

    const overTotals = new Map<number, number>();
    for (const b of balls) {
      overTotals.set(b.overNo, (overTotals.get(b.overNo) ?? 0) + b.runsBatter + b.extraRuns);
    }
    const bestOver = [...overTotals.entries()].sort((a, b) => b[1] - a[1])[0];

    const highlights: [string, string, string] = [
      topBatter
        ? `Top knock: ${topBatter.name} scored ${topBatter.runs} off ${topBatter.balls} balls`
        : `Innings total: ${card.runs}/${card.wickets} in ${card.overs} overs`,
      topBowler
        ? `Best bowling: ${topBowler.name} took ${topBowler.wickets}/${topBowler.runs} in ${topBowler.overs} overs`
        : `Extras conceded: ${card.extras.total}`,
      bestOver
        ? `Biggest over: Over ${bestOver[0]} yielded ${bestOver[1]} runs`
        : `Run rate: ${card.overs}`,
    ];

    const fallbackSummary = `Innings ${innings} closed at ${card.runs}/${card.wickets} (${card.overs} overs). ${highlights[0]}.`;
    const llmSummary = await callLlmWithRetry(
      'Summarize this cricket innings in 2 crisp sentences using ONLY the provided facts and numbers.',
      JSON.stringify({
        innings,
        runs: card.runs,
        wickets: card.wickets,
        overs: card.overs,
        highlights,
      }),
    );

    const summary = llmSummary && llmSummary.length <= 320 ? llmSummary : fallbackSummary;

    await prisma.inningsSummary.upsert({
      where: { matchId_gameNo_innings: { matchId, gameNo, innings } },
      update: { summary, highlights },
      create: { matchId, gameNo, innings, summary, highlights },
    });

    const event: WsSummaryEvent = {
      type: 'summary',
      gameNo,
      innings,
      summary,
      highlights,
      serverTs: Date.now(),
    };
    await publishMatchEvent(matchId, event);
  } catch (err) {
    logger.warn({ err, matchId, gameNo, innings }, 'Async innings summary failed');
  }
}

