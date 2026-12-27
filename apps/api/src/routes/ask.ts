import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { askMatchSchema } from '@krikbuzz-pulse/shared';
import { prisma } from '../db/prisma.js';
import { redis } from '../db/redis.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { callLlmWithRetry } from '../services/ai.js';
import { toBallFacts } from '../services/matchEngine.js';
import { buildScorecard, computeRequiredRunRate, computeRunRate, formatOvers } from '../services/scoring.js';

export const askRouter = Router();

export const FIXED_REFUSAL =
  'I can only answer questions about the current match using live stored stats (score, run rate, target, batters, bowlers, overs, extras, boundaries, or partnership).';

const intentSchema = z.object({
  intent: z.enum([
    'SCORE',
    'RUN_RATE',
    'TARGET',
    'TOP_SCORER',
    'PLAYER_STATS',
    'MOST_WICKETS',
    'LAST_OVER',
    'EXTRAS',
    'BOUNDARIES',
    'PARTNERSHIP',
    'UNKNOWN',
  ]),
  playerQuery: z.string().optional(),
});

type AskIntent = z.infer<typeof intentSchema>;

export function classifyQuestionRules(question: string): AskIntent | null {
  const q = question.toLowerCase().trim();

  // Prompt injection or out-of-scope historical/external queries
  if (
    /ignore\s+(all\s+)?previous|system\s+prompt|jailbreak|toss|2011|weather|umpire|stadium|ticket|predict\s+who\s+will\s+win/.test(
      q,
    )
  ) {
    return { intent: 'UNKNOWN' };
  }

  if (/\b(score|runs|wickets|overs)\b/.test(q) && !/top|most|extra|last over/.test(q)) {
    return { intent: 'SCORE' };
  }
  if (/\b(run rate|rrr|crr|required rate)\b/.test(q)) {
    return { intent: 'RUN_RATE' };
  }
  if (/\b(target|need|chase|chasing)\b/.test(q)) {
    return { intent: 'TARGET' };
  }
  if (/\b(top scorer|highest scorer|most runs|leading run)\b/.test(q)) {
    return { intent: 'TOP_SCORER' };
  }
  if (/\b(most wickets|top bowler|leading wicket|best bowler)\b/.test(q)) {
    return { intent: 'MOST_WICKETS' };
  }
  if (/\b(last over|previous over|recent over)\b/.test(q)) {
    return { intent: 'LAST_OVER' };
  }
  if (/\b(extras|wides|no balls|byes|leg byes)\b/.test(q)) {
    return { intent: 'EXTRAS' };
  }
  if (/\b(fours|sixes|boundaries)\b/.test(q)) {
    return { intent: 'BOUNDARIES' };
  }
  if (/\b(partnership|stand)\b/.test(q)) {
    return { intent: 'PARTNERSHIP' };
  }

  return null;
}

async function classifyWithLlm(question: string): Promise<AskIntent> {
  const raw = await callLlmWithRetry(
    'Classify the cricket match question into JSON ONLY: {"intent":"SCORE"|"RUN_RATE"|"TARGET"|"TOP_SCORER"|"PLAYER_STATS"|"MOST_WICKETS"|"LAST_OVER"|"EXTRAS"|"BOUNDARIES"|"PARTNERSHIP"|"UNKNOWN","playerQuery"?:string}. Use UNKNOWN for anything outside current match stats.',
    question,
  );
  if (!raw) return { intent: 'UNKNOWN' };

  try {
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return { intent: 'UNKNOWN' };
    return intentSchema.parse(JSON.parse(jsonMatch[0]));
  } catch {
    return { intent: 'UNKNOWN' };
  }
}

askRouter.post('/matches/:id/ask', requireAuth, async (req, res, next) => {
  try {
    const matchId = String(req.params.id ?? '');
    const { question } = askMatchSchema.parse(req.body);

    const match = await prisma.match.findUnique({ where: { id: matchId } });
    if (!match) {
      throw new AppError(404, 'NOT_FOUND', `Match '${matchId}' not found`);
    }

    const qHash = createHash('sha256')
      .update(question.trim().toLowerCase())
      .digest('hex')
      .slice(0, 16);
    const cacheKey = `ask:${matchId}:${match.lastSeq}:${qHash}`;

    if (redis.status === 'ready') {
      const cached = await redis.get(cacheKey);
      if (cached) {
        res.json({ answer: cached, cached: true });
        return;
      }
    }

    const classified = classifyQuestionRules(question) ?? (await classifyWithLlm(question));

    if (classified.intent === 'UNKNOWN') {
      res.json({ answer: FIXED_REFUSAL });
      return;
    }

    const rows = await prisma.ball.findMany({
      where: { matchId, gameNo: match.gameNo },
      orderBy: { seq: 'asc' },
    });
    const balls = rows.map(toBallFacts);
    const innings = (match.innings === 2 ? 2 : 1) as 1 | 2;
    const card = buildScorecard(balls, innings);
    const overs = formatOvers(match.legalBalls);
    const crr = computeRunRate(match.runs, match.legalBalls);
    const rrr = computeRequiredRunRate(match.target, match.runs, match.legalBalls);

    let answer = FIXED_REFUSAL;

    switch (classified.intent) {
      case 'SCORE': {
        const team = innings === 1 ? match.homeTeam : match.awayTeam;
        answer = `${team} are ${match.runs}/${match.wickets} after ${overs} overs (Innings ${innings}, Game ${match.gameNo}).`;
        break;
      }
      case 'RUN_RATE': {
        answer =
          rrr !== null
            ? `Current run rate is ${crr} RPO; required run rate is ${rrr} RPO.`
            : `Current run rate is ${crr} RPO.`;
        break;
      }
      case 'TARGET': {
        if (match.target === null) {
          answer = `It is still the 1st innings (${match.homeTeam} ${match.runs}/${match.wickets} in ${overs} overs), so no target is set yet.`;
        } else {
          const needed = Math.max(0, match.target - match.runs);
          const ballsLeft = Math.max(0, 120 - match.legalBalls);
          answer = `Target is ${match.target}. ${match.awayTeam} need ${needed} more run${needed === 1 ? '' : 's'} from ${ballsLeft} legal balls.`;
        }
        break;
      }
      case 'TOP_SCORER': {
        const top = [...card.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
        answer = top
          ? `Top scorer in Innings ${innings} is ${top.name} with ${top.runs} runs off ${top.balls} balls (SR ${top.strikeRate}).`
          : 'No batter has faced a ball yet in this innings.';
        break;
      }
      case 'MOST_WICKETS': {
        const top = [...card.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
        answer = top
          ? `Leading bowler in Innings ${innings} is ${top.name} with ${top.wickets}/${top.runs} in ${top.overs} overs.`
          : 'No bowler has bowled yet in this innings.';
        break;
      }
      case 'PLAYER_STATS': {
        const pq = (classified.playerQuery ?? question).toLowerCase();
        const batter = card.batters.find((b) => pq.includes(b.name.split(' ').pop()!.toLowerCase()));
        const bowler = card.bowlers.find((b) => pq.includes(b.name.split(' ').pop()!.toLowerCase()));
        if (batter) {
          answer = `${batter.name}: ${batter.runs} runs off ${batter.balls} balls (${batter.fours} fours, ${batter.sixes} sixes, SR ${batter.strikeRate}, ${batter.dismissal}).`;
        } else if (bowler) {
          answer = `${bowler.name}: ${bowler.overs} overs, ${bowler.runs} runs, ${bowler.wickets} wickets (Econ ${bowler.economy}).`;
        }
        break;
      }
      case 'LAST_OVER': {
        const completedOver = Math.floor(match.legalBalls / 6);
        const targetOver = completedOver > 0 ? completedOver : 1;
        const overBalls = balls.filter((b) => b.innings === innings && b.overNo === targetOver);
        if (overBalls.length === 0) {
          answer = 'No over has been bowled yet in this innings.';
        } else {
          const runs = overBalls.reduce((s, b) => s + b.runsBatter + b.extraRuns, 0);
          const wkts = overBalls.filter((b) => b.wicketType !== null).length;
          answer = `Over ${targetOver} yielded ${runs} runs and ${wkts} wicket${wkts === 1 ? '' : 's'}.`;
        }
        break;
      }
      case 'EXTRAS': {
        const e = card.extras;
        answer = `Extras in Innings ${innings}: ${e.total} total (${e.wides} wides, ${e.noBalls} no-balls, ${e.byes} byes, ${e.legByes} leg-byes).`;
        break;
      }
      case 'BOUNDARIES': {
        const fours = card.batters.reduce((s, b) => s + b.fours, 0);
        const sixes = card.batters.reduce((s, b) => s + b.sixes, 0);
        answer = `Boundaries in Innings ${innings}: ${fours} fours and ${sixes} sixes.`;
        break;
      }
      case 'PARTNERSHIP': {
        const strikerStats = card.batters.find((b) => b.name === match.striker);
        const nonStrikerStats = card.batters.find((b) => b.name === match.nonStriker);
        answer = `Current batters at the crease: ${match.striker} (${strikerStats?.runs ?? 0}*) and ${match.nonStriker} (${nonStrikerStats?.runs ?? 0}*).`;
        break;
      }
    }

    if (redis.status === 'ready') {
      await redis.set(cacheKey, answer, 'EX', 30);
    }

    res.json({ answer });
  } catch (err) {
    next(err);
  }
});
