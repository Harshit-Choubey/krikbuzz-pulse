import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { URL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import {
  wsConnectQuerySchema,
  type WsBallEvent,
  type WsReplayCompleteEvent,
  type WsServerEvent,
} from '@krikbuzz-pulse/shared';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { wsActiveConnections, wsBroadcastLatencyMs } from '../config/metrics.js';
import { createRedisSubscriber } from '../db/redis.js';
import { getBallsSince, toScoreSnapshot } from '../services/matchEngine.js';
import { prisma } from '../db/prisma.js';

const MAX_PAYLOAD_BYTES = 4096;
const HEARTBEAT_INTERVAL_MS = 30_000;
const SLOW_CONSUMER_BUFFER_BYTES = 64 * 1024;
const MAX_REPLAY_BUFFER_EVENTS = 500;
const REPLAY_CHUNK_SIZE = 50;

interface ClientState {
  ws: WebSocket;
  matchId: string;
  replaying: boolean;
  buffer: Array<{ seq: number | null; raw: string }>;
  lastSentSeq: number;
  isAlive: boolean;
}

export class MatchWsHub {
  private readonly wss: WebSocketServer;
  private readonly rooms = new Map<string, Set<ClientState>>();
  private readonly sub = createRedisSubscriber();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  constructor() {
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_PAYLOAD_BYTES,
    });
  }

  public async attach(server: HttpServer): Promise<void> {
    await this.sub.connect();
    await this.sub.psubscribe('match:*:events');

    this.sub.on('pmessage', (_pattern, channel, message) => {
      const parts = channel.split(':');
      const matchId = parts[1];
      if (!matchId) return;
      this.broadcastRaw(matchId, message);
    });

    server.on('upgrade', (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    });

    this.heartbeatTimer = setInterval(() => {
      for (const clients of this.rooms.values()) {
        for (const client of clients) {
          if (!client.isAlive) {
            client.ws.terminate();
            continue;
          }
          client.isAlive = false;
          client.ws.ping();
        }
      }
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref();

    logger.info('WebSocket hub attached with single Redis psubscribe');
  }

  private handleUpgrade(
    req: IncomingMessage,
    socket: import('node:stream').Duplex,
    head: Buffer,
  ): void {
    const reqUrl = new URL(req.url ?? '/', 'http://localhost');
    if (reqUrl.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    if (env.NODE_ENV === 'production' && req.headers.origin) {
      const allowed = env.CORS_ORIGIN.split(',').map((s) => s.trim());
      if (!allowed.includes(req.headers.origin)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
    }

    const parsed = wsConnectQuerySchema.safeParse({
      matchId: reqUrl.searchParams.get('matchId'),
      since: reqUrl.searchParams.get('since') ?? undefined,
    });
    if (!parsed.success) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      void this.onConnection(ws, parsed.data.matchId, parsed.data.since);
    });
  }

  private async onConnection(
    ws: WebSocket,
    matchId: string,
    since: number | undefined,
  ): Promise<void> {
    const client: ClientState = {
      ws,
      matchId,
      replaying: since !== undefined,
      buffer: [],
      lastSentSeq: since ?? 0,
      isAlive: true,
    };

    // Register BEFORE reading replay so no live event is missed mid-query
    let room = this.rooms.get(matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(matchId, room);
    }
    room.add(client);
    wsActiveConnections.inc();

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('close', () => {
      wsActiveConnections.dec();
      client.buffer = [];
      room?.delete(client);
      if (room && room.size === 0) {
        this.rooms.delete(matchId);
      }
    });

    ws.on('error', (err) => {
      logger.warn({ err, matchId }, 'WebSocket client error');
      ws.terminate();
    });

    if (since !== undefined) {
      await this.runReplay(client, matchId, since);
    }
  }

  private async runReplay(
    client: ClientState,
    matchId: string,
    since: number,
  ): Promise<void> {
    try {
      const [matchRow, missedBalls] = await Promise.all([
        prisma.match.findUnique({ where: { id: matchId } }),
        getBallsSince(matchId, since),
      ]);

      if (!matchRow || client.ws.readyState !== WebSocket.OPEN) {
        client.ws.close(1008, 'Match not found');
        return;
      }

      const snapshot = toScoreSnapshot(matchRow);
      let replayedCount = 0;

      for (let i = 0; i < missedBalls.length; i += REPLAY_CHUNK_SIZE) {
        if (client.ws.readyState !== WebSocket.OPEN) return;
        const chunk = missedBalls.slice(i, i + REPLAY_CHUNK_SIZE);
        for (const ball of chunk) {
          const event: WsBallEvent = {
            type: 'ball',
            seq: ball.seq,
            ball,
            score: snapshot,
            serverTs: Date.now(),
          };
          client.ws.send(JSON.stringify(event));
          client.lastSentSeq = Math.max(client.lastSentSeq, ball.seq);
          replayedCount += 1;
        }
        if (client.ws.bufferedAmount > SLOW_CONSUMER_BUFFER_BYTES / 2) {
          await new Promise((r) => setTimeout(r, 10));
        }
      }

      // Flush buffered live events, deduplicating by seq
      for (const item of client.buffer) {
        if (client.ws.readyState !== WebSocket.OPEN) return;
        if (item.seq !== null && item.seq <= client.lastSentSeq) {
          continue;
        }
        client.ws.send(item.raw);
        if (item.seq !== null) {
          client.lastSentSeq = Math.max(client.lastSentSeq, item.seq);
        }
      }
      client.buffer = [];

      const doneEvent: WsReplayCompleteEvent = {
        type: 'replay_complete',
        replayedCount,
        latestSeq: client.lastSentSeq,
        serverTs: Date.now(),
      };
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(JSON.stringify(doneEvent));
      }
      client.replaying = false;
    } catch (err) {
      logger.error({ err, matchId, since }, 'WS replay failed');
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.close(1011, 'Replay failed');
      }
    }
  }

  private broadcastRaw(matchId: string, raw: string): void {
    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) return;

    let seq: number | null = null;
    let serverTs: number | null = null;
    try {
      const parsed = JSON.parse(raw) as WsServerEvent;
      serverTs = parsed.serverTs;
      if (parsed.type === 'ball') {
        seq = parsed.seq;
      }
    } catch {
      return;
    }

    if (serverTs !== null) {
      wsBroadcastLatencyMs.observe(Math.max(0, Date.now() - serverTs));
    }

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;

      if (client.replaying) {
        if (client.buffer.length < MAX_REPLAY_BUFFER_EVENTS) {
          client.buffer.push({ seq, raw });
        } else {
          client.ws.close(1008, 'Replay buffer overflow');
        }
        continue;
      }

      if (client.ws.bufferedAmount > SLOW_CONSUMER_BUFFER_BYTES) {
        logger.warn({ matchId }, 'Closing slow WS consumer due to backpressure');
        client.ws.close(1008, 'Slow consumer');
        continue;
      }

      client.ws.send(raw);
      if (seq !== null) {
        client.lastSentSeq = Math.max(client.lastSentSeq, seq);
      }
    }
  }

  public async close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const room of this.rooms.values()) {
      for (const client of room) {
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.close(1001, 'Server shutting down');
        }
      }
    }
    this.rooms.clear();
    await Promise.allSettled([
      this.sub.quit(),
      new Promise<void>((resolve) => this.wss.close(() => resolve())),
    ]);
  }
}

export const wsHub = new MatchWsHub();

