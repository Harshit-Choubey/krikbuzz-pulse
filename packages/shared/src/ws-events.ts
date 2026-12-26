import type {
  BallFacts,
  ChatMessageDTO,
  LeaderboardEntry,
  ScoreSnapshot,
} from './types.js';

export type WsBallEvent = {
  type: 'ball';
  seq: number;
  ball: BallFacts;
  score: ScoreSnapshot;
  serverTs: number;
};

export type WsCommentaryEvent = {
  type: 'commentary';
  ballSeq: number;
  text: string;
  serverTs: number;
};

export type WsLeaderboardEvent = {
  type: 'leaderboard';
  entries: LeaderboardEntry[];
  serverTs: number;
};

export type WsChatEvent = {
  type: 'chat';
  message: ChatMessageDTO;
  serverTs: number;
};

export type WsSummaryEvent = {
  type: 'summary';
  gameNo: number;
  innings: 1 | 2;
  summary: string;
  highlights: [string, string, string];
  serverTs: number;
};

export type WsReplayCompleteEvent = {
  type: 'replay_complete';
  replayedCount: number;
  latestSeq: number;
  serverTs: number;
};

export type WsServerEvent =
  | WsBallEvent
  | WsCommentaryEvent
  | WsLeaderboardEvent
  | WsChatEvent
  | WsSummaryEvent
  | WsReplayCompleteEvent;

