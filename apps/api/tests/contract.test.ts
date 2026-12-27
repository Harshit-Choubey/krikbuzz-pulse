import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { WsServerEvent } from '@krikbuzz-pulse/shared';
import { env } from '../src/config/env.js';
import { disconnectPrisma, prisma } from '../src/db/prisma.js';
import { redis } from '../src/db/redis.js';
import { app } from '../src/index.js';
import { wsHub } from '../src/ws/hub.js';

let server: Server;
let baseUrl: string;
let wsBaseUrl: string;
let fanToken: string;
let adminToken: string;
const testEmail = `contract_${Date.now()}@krikbuzz.pulse`;

beforeAll(async () => {
  if (redis.status !== 'ready') {
    await redis.connect();
  }
  await prisma.$connect();

  server = createServer(app);
  await wsHub.attach(server);

  await new Promise<void>((resolve) => {
    server.listen(0, () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      wsBaseUrl = `ws://127.0.0.1:${addr.port}/ws`;
      resolve();
    });
  });

  // Login seeded admin
  const adminRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
    }),
  });
  const adminBody = (await adminRes.json()) as { token: string };
  adminToken = adminBody.token;
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: testEmail } });
  await wsHub.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await Promise.allSettled([redis.quit(), disconnectPrisma()]);
});

describe('Live API & WebSocket contract tests (real Postgres + Redis)', () => {
  it('returns ok on /api/health, ready on /api/ready, and Prometheus metrics on /metrics', async () => {
    const h = await fetch(`${baseUrl}/api/health`);
    expect(h.status).toBe(200);
    expect(await h.json()).toEqual({ status: 'ok' });

    const r = await fetch(`${baseUrl}/api/ready`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ status: 'ready', db: 'ok', redis: 'ok' });

    const m = await fetch(`${baseUrl}/metrics`);
    expect(m.status).toBe(200);
    expect(await m.text()).toContain('krikbuzz_ws_active_connections');
  });

  it('signs up a fan (ignoring role=admin) and logs in', async () => {
    const signup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: testEmail,
        password: 'Password123!',
        name: 'Contract Fan',
        role: 'admin',
      }),
    });
    expect(signup.status).toBe(201);
    const sBody = (await signup.json()) as { token: string; user: { role: string } };
    expect(sBody.user.role).toBe('fan');

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: testEmail, password: 'Password123!' }),
    });
    expect(login.status).toBe(200);
    const lBody = (await login.json()) as { token: string };
    fanToken = lBody.token;
    expect(fanToken.length).toBeGreaterThan(20);
  });

  it('enforces RBAC on /simulate and streams balls via /balls?since=', async () => {
    const unauth = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: 'POST' });
    expect(unauth.status).toBe(401);

    const fanRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fanToken}` },
    });
    expect(fanRes.status).toBe(403);

    const matchBefore = await fetch(`${baseUrl}/api/matches/demo`);
    const beforeBody = (await matchBefore.json()) as { match: { lastSeq: number } };
    const prevSeq = beforeBody.match.lastSeq;

    const adminRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ outcome: '4' }),
    });
    expect(adminRes.status).toBe(201);

    const ballsRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=${prevSeq}`);
    expect(ballsRes.status).toBe(200);
    const ballsBody = (await ballsRes.json()) as { balls: Array<{ seq: number }> };
    expect(ballsBody.balls.length).toBeGreaterThanOrEqual(1);
    expect(ballsBody.balls[0]!.seq).toBe(prevSeq + 1);
  });

  it('handles concurrent Promise.all double prediction with 201 and 409', async () => {
    const matchRes = await fetch(`${baseUrl}/api/matches/demo`);
    const matchBody = (await matchRes.json()) as {
      match: { innings: 1 | 2; legalBalls: number };
    };
    const lb = matchBody.match.legalBalls;
    const openOver = Math.floor(lb / 6) + 1 + (lb % 6 === 0 ? 0 : 1);

    const payload = JSON.stringify({
      innings: matchBody.match.innings,
      over: openOver,
      bucket: '6-10',
    });

    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${fanToken}` },
        body: payload,
      }),
      fetch(`${baseUrl}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${fanToken}` },
        body: payload,
      }),
    ]);

    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
  });

  it('enforces chat rate limit (5/10s -> 429), Hinglish 422, and Ask refusal', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const r = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${fanToken}` },
        body: JSON.stringify({ text: `Contract test cheer ${i}` }),
      });
      statuses.push(r.status);
    }
    expect(statuses.slice(0, 5)).toEqual([201, 201, 201, 201, 201]);
    expect(statuses[5]).toBe(429);

    // Separate user for 422 check so rate limit doesn't mask 422
    const abuse = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ text: 'you are a bhosdike' }),
    });
    expect(abuse.status).toBe(422);

    const ask = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ question: 'who won the toss in 2011?' }),
    });
    expect(ask.status).toBe(200);
    const askBody = (await ask.json()) as { answer: string };
    expect(askBody.answer).toContain('only answer questions about the current match');
  });

  it('replays missed balls in order on WS /ws?matchId=demo&since=<seq>', async () => {
    const matchRes = await fetch(`${baseUrl}/api/matches/demo`);
    const matchBody = (await matchRes.json()) as { match: { lastSeq: number } };
    const since = Math.max(0, matchBody.match.lastSeq - 3);

    const events = await new Promise<WsServerEvent[]>((resolve, reject) => {
      const received: WsServerEvent[] = [];
      const ws = new WebSocket(`${wsBaseUrl}?matchId=demo&since=${since}`);
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error('WS replay timed out'));
      }, 5000);

      ws.on('message', (data) => {
        const ev = JSON.parse(data.toString()) as WsServerEvent;
        received.push(ev);
        if (ev.type === 'replay_complete') {
          clearTimeout(timer);
          ws.close();
          resolve(received);
        }
      });
      ws.on('error', reject);
    });

    const ballSeqs = events
      .filter((e): e is Extract<WsServerEvent, { type: 'ball' }> => e.type === 'ball')
      .map((e) => e.seq);

    expect(ballSeqs.length).toBeGreaterThanOrEqual(1);
    for (let i = 1; i < ballSeqs.length; i += 1) {
      expect(ballSeqs[i]).toBeGreaterThan(ballSeqs[i - 1]!);
    }
  });
});
