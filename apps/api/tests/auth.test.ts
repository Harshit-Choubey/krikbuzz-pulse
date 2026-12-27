import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { signupSchema } from '@krikbuzz-pulse/shared';
import { app } from '../src/index.js';
import { signAuthToken } from '../src/middleware/auth.js';

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('Auth & RBAC guards', () => {
  it('strips client-supplied role and normalizes email in signupSchema', () => {
    const parsed = signupSchema.parse({
      email: '  Fan.User@Example.COM ',
      name: 'Fan User',
      password: 'Password123!',
      role: 'admin',
    });
    expect(parsed.email).toBe('fan.user@example.com');
    expect('role' in parsed).toBe(false);
  });

  it('returns 401 on /simulate without a token', async () => {
    const res = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns 401 on /simulate with a malformed token', async () => {
    const res = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer not-a-valid-jwt',
      },
      body: '{}',
    });
    expect(res.status).toBe(401);
  });

  it('returns 403 on /simulate when authenticated as a fan', async () => {
    const fanToken = signAuthToken({
      id: 'fan-1',
      email: 'fan@krikbuzz.pulse',
      name: 'Demo Fan',
      role: 'fan',
    });
    const res = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${fanToken}`,
      },
      body: '{}',
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('FORBIDDEN');
  });
});
