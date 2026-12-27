import { describe, expect, it } from 'vitest';
import type { BallFacts } from '@krikbuzz-pulse/shared';
import {
  applyBall,
  buildScorecard,
  computeRequiredRunRate,
  computeRunRate,
  computeWinProbabilityHome,
  formatOvers,
  mapOverRunsToBucket,
  scorePrediction,
  type MatchEngineState,
} from '../src/services/scoring.js';

function baseState(overrides: Partial<MatchEngineState> = {}): MatchEngineState {
  return {
    innings: 1,
    status: 'LIVE',
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    target: null,
    striker: 'R. Sharma',
    nonStriker: 'Y. Jaiswal',
    bowler: 'M. Starc',
    isFreeHit: false,
    ...overrides,
  };
}

describe('overs and run rate helpers', () => {
  it('formats overs correctly including 0.5 -> 1.0 boundary', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(120)).toBe('20.0');
  });

  it('computes run rate safely at 0 balls', () => {
    expect(computeRunRate(0, 0)).toBe(0);
    expect(computeRunRate(10, 0)).toBe(0);
    expect(computeRunRate(36, 24)).toBe(9);
  });

  it('computes required run rate for chases', () => {
    expect(computeRequiredRunRate(null, 50, 30)).toBeNull();
    expect(computeRequiredRunRate(180, 180, 114)).toBe(0);
    expect(computeRequiredRunRate(180, 120, 90)).toBe(12);
    expect(computeRequiredRunRate(180, 170, 120)).toBeNull();
  });

  it('clamps win probability within bounds', () => {
    expect(
      computeWinProbabilityHome({ innings: 1, runs: 0, wickets: 0, legalBalls: 0, target: null }),
    ).toBe(50);
    expect(
      computeWinProbabilityHome({ innings: 2, runs: 180, wickets: 3, legalBalls: 110, target: 180 }),
    ).toBe(100);
    expect(
      computeWinProbabilityHome({ innings: 2, runs: 150, wickets: 10, legalBalls: 100, target: 180 }),
    ).toBe(0);
  });
});

describe('prediction buckets and scoring', () => {
  it('maps over runs to 0-5, 6-10, 11+', () => {
    expect(mapOverRunsToBucket(0)).toBe('0-5');
    expect(mapOverRunsToBucket(5)).toBe('0-5');
    expect(mapOverRunsToBucket(6)).toBe('6-10');
    expect(mapOverRunsToBucket(10)).toBe('6-10');
    expect(mapOverRunsToBucket(11)).toBe('11+');
    expect(mapOverRunsToBucket(24)).toBe('11+');
  });

  it('scores 10 for exact, 3 for adjacent, 0 otherwise', () => {
    expect(scorePrediction('0-5', 4)).toBe(10);
    expect(scorePrediction('0-5', 8)).toBe(3);
    expect(scorePrediction('0-5', 14)).toBe(0);
    expect(scorePrediction('6-10', 3)).toBe(3);
    expect(scorePrediction('6-10', 9)).toBe(10);
    expect(scorePrediction('6-10', 15)).toBe(3);
    expect(scorePrediction('11+', 5)).toBe(0);
    expect(scorePrediction('11+', 10)).toBe(3);
    expect(scorePrediction('11+', 18)).toBe(10);
  });
});

describe('applyBall domain rules', () => {
  it('handles wides and no-balls without advancing legalBalls and sets free hit on no-ball', () => {
    const s1 = baseState({ legalBalls: 5 });
    const wideRes = applyBall(s1, {
      runsBatter: 0,
      extraType: 'WIDE',
      extraRuns: 1,
      wicketType: null,
    });
    expect(wideRes.isLegal).toBe(false);
    expect(wideRes.nextState.legalBalls).toBe(5);
    expect(wideRes.nextState.runs).toBe(1);
    expect(wideRes.overCompleted).toBe(false);

    const nbRes = applyBall(s1, {
      runsBatter: 4,
      extraType: 'NO_BALL',
      extraRuns: 1,
      wicketType: null,
    });
    expect(nbRes.isLegal).toBe(false);
    expect(nbRes.nextState.legalBalls).toBe(5);
    expect(nbRes.nextState.runs).toBe(5);
    expect(nbRes.nextState.isFreeHit).toBe(true);
  });

  it('rotates strike on odd runs and again at end of over', () => {
    const s1 = baseState({ legalBalls: 4 });
    const oddBall = applyBall(s1, {
      runsBatter: 1,
      extraType: null,
      extraRuns: 0,
      wicketType: null,
    });
    expect(oddBall.nextState.striker).toBe('Y. Jaiswal');
    expect(oddBall.nextState.nonStriker).toBe('R. Sharma');

    const endOverBall = applyBall(oddBall.nextState, {
      runsBatter: 1,
      extraType: null,
      extraRuns: 0,
      wicketType: null,
      nextBowler: 'P. Cummins',
    });
    // Odd run swaps (Sharma -> striker), then end-of-over swaps back (Jaiswal -> striker)
    expect(endOverBall.overCompleted).toBe(true);
    expect(endOverBall.nextState.legalBalls).toBe(6);
    expect(endOverBall.nextState.striker).toBe('Y. Jaiswal');
    expect(endOverBall.nextState.bowler).toBe('P. Cummins');
  });

  it('handles byes and leg-byes as legal balls with strike rotation on odd extras', () => {
    const res = applyBall(baseState(), {
      runsBatter: 0,
      extraType: 'LEG_BYE',
      extraRuns: 1,
      wicketType: null,
    });
    expect(res.isLegal).toBe(true);
    expect(res.nextState.legalBalls).toBe(1);
    expect(res.nextState.runs).toBe(1);
    expect(res.nextState.striker).toBe('Y. Jaiswal');
  });

  it('replaces dismissed batter and rejects illegal wicket types on no-ball/wide', () => {
    const wkt = applyBall(baseState(), {
      runsBatter: 0,
      extraType: null,
      extraRuns: 0,
      wicketType: 'BOWLED',
      playerOut: 'R. Sharma',
      nextBatter: 'V. Kohli',
    });
    expect(wkt.nextState.wickets).toBe(1);
    expect(wkt.nextState.striker).toBe('V. Kohli');

    expect(() =>
      applyBall(baseState(), {
        runsBatter: 0,
        extraType: 'NO_BALL',
        extraRuns: 1,
        wicketType: 'BOWLED',
      }),
    ).toThrow();
  });

  it('detects innings end on 10th wicket, 20th over, or chase target reached', () => {
    const allOut = applyBall(baseState({ wickets: 9 }), {
      runsBatter: 0,
      extraType: null,
      extraRuns: 0,
      wicketType: 'CAUGHT',
      playerOut: 'R. Sharma',
    });
    expect(allOut.inningsCompleted).toBe(true);
    expect(allOut.nextState.status).toBe('INNINGS_BREAK');

    const oversDone = applyBall(baseState({ legalBalls: 119 }), {
      runsBatter: 2,
      extraType: null,
      extraRuns: 0,
      wicketType: null,
    });
    expect(oversDone.inningsCompleted).toBe(true);
    expect(oversDone.nextState.status).toBe('INNINGS_BREAK');

    const chased = applyBall(
      baseState({ innings: 2, runs: 160, target: 164, legalBalls: 100 }),
      {
        runsBatter: 4,
        extraType: null,
        extraRuns: 0,
        wicketType: null,
      },
    );
    expect(chased.inningsCompleted).toBe(true);
    expect(chased.matchCompleted).toBe(true);
    expect(chased.nextState.status).toBe('COMPLETED');
  });
});

describe('buildScorecard', () => {
  it('aggregates batters, bowlers, extras, and fall of wickets accurately', () => {
    const balls: BallFacts[] = [
      {
        matchId: 'demo',
        seq: 1,
        gameNo: 1,
        innings: 1,
        overNo: 1,
        ballInOver: 1,
        striker: 'R. Sharma',
        nonStriker: 'Y. Jaiswal',
        bowler: 'M. Starc',
        runsBatter: 4,
        extraType: null,
        extraRuns: 0,
        isLegal: true,
        isFreeHit: false,
        wicketType: null,
        playerOut: null,
        commentary: 'Four!',
        createdAt: '2026-01-01T00:00:00Z',
      },
      {
        matchId: 'demo',
        seq: 2,
        gameNo: 1,
        innings: 1,
        overNo: 1,
        ballInOver: 2,
        striker: 'R. Sharma',
        nonStriker: 'Y. Jaiswal',
        bowler: 'M. Starc',
        runsBatter: 0,
        extraType: 'WIDE',
        extraRuns: 1,
        isLegal: false,
        isFreeHit: false,
        wicketType: null,
        playerOut: null,
        commentary: 'Wide ball',
        createdAt: '2026-01-01T00:00:03Z',
      },
      {
        matchId: 'demo',
        seq: 3,
        gameNo: 1,
        innings: 1,
        overNo: 1,
        ballInOver: 2,
        striker: 'R. Sharma',
        nonStriker: 'Y. Jaiswal',
        bowler: 'M. Starc',
        runsBatter: 0,
        extraType: 'LEG_BYE',
        extraRuns: 1,
        isLegal: true,
        isFreeHit: false,
        wicketType: 'RUN_OUT',
        playerOut: 'Y. Jaiswal',
        commentary: 'Run out!',
        createdAt: '2026-01-01T00:00:06Z',
      },
    ];

    const card = buildScorecard(balls, 1);
    expect(card.runs).toBe(6);
    expect(card.wickets).toBe(1);
    expect(card.overs).toBe('0.2');
    expect(card.extras).toEqual({ wides: 1, noBalls: 0, byes: 0, legByes: 1, total: 2 });

    const sharma = card.batters.find((b) => b.name === 'R. Sharma');
    expect(sharma).toMatchObject({ runs: 4, balls: 2, fours: 1, dismissal: 'not out' });

    const jaiswal = card.batters.find((b) => b.name === 'Y. Jaiswal');
    expect(jaiswal?.dismissal).toBe('run out');

    const starc = card.bowlers.find((b) => b.name === 'M. Starc');
    // Starc conceded 4 + 1 wide (leg-bye not charged to bowler), and run-out not credited
    expect(starc).toMatchObject({ overs: '0.2', runs: 5, wickets: 0 });
    expect(card.fallOfWickets).toHaveLength(1);
    expect(card.fallOfWickets[0]).toMatchObject({
      wicketNo: 1,
      score: 6,
      overs: '0.2',
      playerOut: 'Y. Jaiswal',
    });
  });
});

