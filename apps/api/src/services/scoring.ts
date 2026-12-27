import type {
  BallFacts,
  ExtraType,
  MatchStatus,
  PredictionBucket,
  WicketType,
} from '@krikbuzz-pulse/shared';

export const MAX_OVERS = 20;
export const MAX_LEGAL_BALLS = MAX_OVERS * 6;
export const MAX_WICKETS = 10;

const BUCKET_ORDER: readonly PredictionBucket[] = ['0-5', '6-10', '11+'];

export function formatOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.floor(legalBalls));
  const overs = Math.floor(safe / 6);
  const balls = safe % 6;
  return `${overs}.${balls}`;
}

export function getCurrentOverNumber(legalBalls: number): number {
  return Math.floor(Math.max(0, legalBalls) / 6) + 1;
}

export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Math.round((runs / (legalBalls / 6)) * 100) / 100;
}

export function computeRequiredRunRate(
  target: number | null,
  runs: number,
  legalBalls: number,
): number | null {
  if (target === null) return null;
  const needed = target - runs;
  if (needed <= 0) return 0;
  const ballsLeft = MAX_LEGAL_BALLS - legalBalls;
  if (ballsLeft <= 0) return null;
  return Math.round((needed / (ballsLeft / 6)) * 100) / 100;
}

export function computeWinProbabilityHome(params: {
  innings: 1 | 2;
  runs: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
}): number {
  const { innings, runs, wickets, legalBalls, target } = params;
  if (innings === 1) {
    const projected = legalBalls > 0 ? (runs / legalBalls) * MAX_LEGAL_BALLS : 165;
    const wicketPenalty = wickets * 4.5;
    const raw = 50 + (projected - 165 - wicketPenalty) * 0.35;
    return Math.max(5, Math.min(95, Math.round(raw)));
  }

  if (target === null) return 50;
  const needed = target - runs;
  if (needed <= 0) return 100;
  const ballsLeft = MAX_LEGAL_BALLS - legalBalls;
  if (ballsLeft <= 0 || wickets >= MAX_WICKETS) return 0;

  const rrr = (needed / ballsLeft) * 6;
  const wicketsInHand = MAX_WICKETS - wickets;
  const raw = 55 - (rrr - 8.25) * 8 + (wicketsInHand - 5) * 4;
  return Math.max(1, Math.min(99, Math.round(raw)));
}

export function mapOverRunsToBucket(overRuns: number): PredictionBucket {
  if (overRuns <= 5) return '0-5';
  if (overRuns <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predicted: PredictionBucket, actualOverRuns: number): number {
  const actualBucket = mapOverRunsToBucket(actualOverRuns);
  const diff = Math.abs(
    BUCKET_ORDER.indexOf(predicted) - BUCKET_ORDER.indexOf(actualBucket),
  );
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export interface MatchEngineState {
  innings: 1 | 2;
  status: MatchStatus;
  runs: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  striker: string;
  nonStriker: string;
  bowler: string;
  isFreeHit: boolean;
}

export interface DeliveryInput {
  runsBatter: number;
  extraType: ExtraType | null;
  extraRuns: number;
  wicketType: WicketType | null;
  playerOut?: string | null;
  nextBatter?: string | null;
  nextBowler?: string | null;
}

export interface AppliedBallResult {
  nextState: MatchEngineState;
  overNo: number;
  ballInOver: number;
  isLegal: boolean;
  totalRunsThisBall: number;
  overCompleted: boolean;
  inningsCompleted: boolean;
  matchCompleted: boolean;
}

export function applyBall(
  state: MatchEngineState,
  delivery: DeliveryInput,
): AppliedBallResult {
  const isWide = delivery.extraType === 'WIDE';
  const isNoBall = delivery.extraType === 'NO_BALL';
  const isLegal = !isWide && !isNoBall;

  if (delivery.wicketType && isNoBall && delivery.wicketType !== 'RUN_OUT') {
    throw new Error(`Invalid wicket ${delivery.wicketType} on a NO_BALL`);
  }
  if (
    delivery.wicketType &&
    isWide &&
    delivery.wicketType !== 'RUN_OUT' &&
    delivery.wicketType !== 'STUMPED'
  ) {
    throw new Error(`Invalid wicket ${delivery.wicketType} on a WIDE`);
  }

  const legalBalls = state.legalBalls + (isLegal ? 1 : 0);
  const overNo = Math.floor(state.legalBalls / 6) + 1;
  const ballInOver = isLegal ? ((legalBalls - 1) % 6) + 1 : (state.legalBalls % 6) + 1;

  const totalRunsThisBall = delivery.runsBatter + delivery.extraRuns;
  const runs = state.runs + totalRunsThisBall;
  const wickets = state.wickets + (delivery.wicketType ? 1 : 0);

  // Determine runs physically run between wickets for strike rotation
  const runsForRotation =
    delivery.extraType === 'WIDE' ||
    delivery.extraType === 'BYE' ||
    delivery.extraType === 'LEG_BYE'
      ? Math.max(0, delivery.extraRuns - (delivery.extraType === 'WIDE' ? 1 : 0))
      : delivery.runsBatter;

  let striker = state.striker;
  let nonStriker = state.nonStriker;

  if (runsForRotation % 2 === 1) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  if (delivery.wicketType && delivery.nextBatter) {
    const outPlayer = delivery.playerOut ?? striker;
    if (outPlayer === nonStriker) {
      nonStriker = delivery.nextBatter;
    } else {
      striker = delivery.nextBatter;
    }
  }

  const overCompleted = isLegal && legalBalls % 6 === 0;
  let bowler = state.bowler;
  if (overCompleted) {
    [striker, nonStriker] = [nonStriker, striker];
    if (delivery.nextBowler) {
      bowler = delivery.nextBowler;
    }
  }

  const targetReached =
    state.innings === 2 && state.target !== null && runs >= state.target;
  const allOut = wickets >= MAX_WICKETS;
  const oversFinished = legalBalls >= MAX_LEGAL_BALLS;
  const inningsCompleted = targetReached || allOut || oversFinished;
  const matchCompleted = state.innings === 2 && inningsCompleted;

  const nextStatus: MatchStatus = matchCompleted
    ? 'COMPLETED'
    : inningsCompleted
      ? 'INNINGS_BREAK'
      : 'LIVE';

  const nextFreeHit = isNoBall ? true : isLegal ? false : state.isFreeHit;

  return {
    nextState: {
      innings: state.innings,
      status: nextStatus,
      runs,
      wickets,
      legalBalls,
      target: state.target,
      striker,
      nonStriker,
      bowler,
      isFreeHit: nextFreeHit,
    },
    overNo,
    ballInOver,
    isLegal,
    totalRunsThisBall,
    overCompleted,
    inningsCompleted,
    matchCompleted,
  };
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  dismissal: string;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
}

export interface Scorecard {
  innings: 1 | 2;
  runs: number;
  wickets: number;
  overs: string;
  extras: {
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
    total: number;
  };
  batters: BatterStats[];
  bowlers: BowlerStats[];
  fallOfWickets: Array<{
    wicketNo: number;
    score: number;
    overs: string;
    playerOut: string;
  }>;
}

export function buildScorecard(balls: BallFacts[], innings: 1 | 2): Scorecard {
  const inningsBalls = balls.filter((b) => b.innings === innings);
  const batterMap = new Map<string, BatterStats>();
  const bowlerMap = new Map<string, BowlerStats>();
  const extras = { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 };
  const fallOfWickets: Scorecard['fallOfWickets'] = [];

  let totalRuns = 0;
  let totalWickets = 0;
  let legalBalls = 0;

  const ensureBatter = (name: string): BatterStats => {
    let b = batterMap.get(name);
    if (!b) {
      b = { name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, dismissal: 'not out' };
      batterMap.set(name, b);
    }
    return b;
  };

  const ensureBowler = (name: string): BowlerStats => {
    let bw = bowlerMap.get(name);
    if (!bw) {
      bw = { name, legalBalls: 0, overs: '0.0', runs: 0, wickets: 0, economy: 0 };
      bowlerMap.set(name, bw);
    }
    return bw;
  };

  for (const ball of inningsBalls) {
    const batter = ensureBatter(ball.striker);
    ensureBatter(ball.nonStriker);
    const bowler = ensureBowler(ball.bowler);

    const ballRuns = ball.runsBatter + ball.extraRuns;
    totalRuns += ballRuns;
    if (ball.isLegal) legalBalls += 1;

    if (ball.extraType !== 'WIDE') {
      batter.balls += 1;
    }
    batter.runs += ball.runsBatter;
    if (ball.runsBatter === 4) batter.fours += 1;
    if (ball.runsBatter === 6) batter.sixes += 1;

    if (ball.extraType === 'WIDE') extras.wides += ball.extraRuns;
    if (ball.extraType === 'NO_BALL') extras.noBalls += ball.extraRuns;
    if (ball.extraType === 'BYE') extras.byes += ball.extraRuns;
    if (ball.extraType === 'LEG_BYE') extras.legByes += ball.extraRuns;
    extras.total += ball.extraRuns;

    if (ball.isLegal) bowler.legalBalls += 1;
    const bowlerConceded =
      ball.runsBatter +
      (ball.extraType === 'WIDE' || ball.extraType === 'NO_BALL' ? ball.extraRuns : 0);
    bowler.runs += bowlerConceded;

    if (ball.wicketType) {
      totalWickets += 1;
      const outName = ball.playerOut ?? ball.striker;
      const outBatter = ensureBatter(outName);
      outBatter.dismissal =
        ball.wicketType === 'RUN_OUT'
          ? 'run out'
          : `${ball.wicketType.toLowerCase()} b ${ball.bowler}`;
      if (ball.wicketType !== 'RUN_OUT') {
        bowler.wickets += 1;
      }
      fallOfWickets.push({
        wicketNo: totalWickets,
        score: totalRuns,
        overs: formatOvers(legalBalls),
        playerOut: outName,
      });
    }
  }

  for (const b of batterMap.values()) {
    b.strikeRate = b.balls > 0 ? Math.round((b.runs / b.balls) * 10000) / 100 : 0;
  }
  for (const bw of bowlerMap.values()) {
    bw.overs = formatOvers(bw.legalBalls);
    bw.economy = computeRunRate(bw.runs, bw.legalBalls);
  }

  return {
    innings,
    runs: totalRuns,
    wickets: totalWickets,
    overs: formatOvers(legalBalls),
    extras,
    batters: Array.from(batterMap.values()),
    bowlers: Array.from(bowlerMap.values()),
    fallOfWickets,
  };
}

