export type UserRole = 'fan' | 'admin';

export type MatchStatus = 'LIVE' | 'INNINGS_BREAK' | 'COMPLETED';

export type ExtraType = 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE';

export type WicketType =
  | 'BOWLED'
  | 'CAUGHT'
  | 'LBW'
  | 'RUN_OUT'
  | 'STUMPED'
  | 'HIT_WICKET';

export type PredictionBucket = '0-5' | '6-10' | '11+';

export type PredictionStatus = 'OPEN' | 'SETTLED' | 'VOIDED';

export interface ScoreSnapshot {
  matchId: string;
  gameNo: number;
  innings: 1 | 2;
  status: MatchStatus;
  runs: number;
  wickets: number;
  legalBalls: number;
  oversDisplay: string;
  runRate: number;
  requiredRunRate: number | null;
  target: number | null;
  lastSeq: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  winProbabilityHome: number;
}

export interface BallFacts {
  matchId: string;
  seq: number;
  gameNo: number;
  innings: 1 | 2;
  overNo: number;
  ballInOver: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  runsBatter: number;
  extraType: ExtraType | null;
  extraRuns: number;
  isLegal: boolean;
  isFreeHit: boolean;
  wicketType: WicketType | null;
  playerOut: string | null;
  commentary: string;
  createdAt: string;
}

export interface LeaderboardEntry {
  userId: string;
  name: string;
  points: number;
  rank: number;
}

export interface ChatMessageDTO {
  id: string;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
}

export interface ApiErrorResponse {
  error: {
    code:
      | 'BAD_REQUEST'
      | 'UNAUTHORIZED'
      | 'FORBIDDEN'
      | 'NOT_FOUND'
      | 'CONFLICT'
      | 'UNPROCESSABLE_ENTITY'
      | 'RATE_LIMITED'
      | 'INTERNAL_ERROR';
    message: string;
  };
}

