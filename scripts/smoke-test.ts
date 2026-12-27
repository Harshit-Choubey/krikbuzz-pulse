import { spawn } from 'node:child_process';

const BASE = 'http://127.0.0.1:4000/api';

async function waitForReady(): Promise<void> {
  for (let i = 0; i < 30; i += 1) {
    try {
      const res = await fetch(`${BASE}/ready`);
      if (res.ok) {
        const body = await res.json();
        console.log('GET /api/ready ->', res.status, JSON.stringify(body));
        return;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('Server failed to become ready');
}

async function runCmd(cmd: string, args: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', shell: true });
    child.on('exit', (code) => resolve(code ?? 1));
    child.on('error', reject);
  });
}

async function main(): Promise<void> {
  const api = spawn('node', ['apps/api/dist/index.js'], { stdio: 'pipe' });
  api.stderr.on('data', (d) => process.stderr.write(d));

  try {
    await waitForReady();

    // 1. Login as seeded fan
    const loginRes = await fetch(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'fan@krikbuzz.pulse', password: 'FanPass123!' }),
    });
    const loginBody = (await loginRes.json()) as { token: string };
    const token = loginBody.token;
    console.log('POST /api/auth/login ->', loginRes.status);

    // 2. Check current match state to get open over
    const matchRes = await fetch(`${BASE}/matches/demo`);
    const matchBody = (await matchRes.json()) as {
      match: { innings: 1 | 2; legalBalls: number };
    };
    const lb = matchBody.match.legalBalls;
    const openOver = Math.floor(lb / 6) + 1 + (lb % 6 === 0 ? 0 : 1);

    // 3. Promise.all double prediction -> one 201, one 409
    const predPayload = JSON.stringify({
      innings: matchBody.match.innings,
      over: openOver,
      bucket: '6-10',
    });
    const [p1, p2] = await Promise.all([
      fetch(`${BASE}/matches/demo/predictions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: predPayload,
      }),
      fetch(`${BASE}/matches/demo/predictions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: predPayload,
      }),
    ]);
    const predStatuses = [p1.status, p2.status].sort();
    console.log('Promise.all double prediction ->', predStatuses);
    if (predStatuses[0] !== 201 || predStatuses[1] !== 409) {
      throw new Error(`Expected [201, 409], got ${JSON.stringify(predStatuses)}`);
    }

    // 4. 6-message /chat burst -> 5x 201, 6th -> 429 with Retry-After
    const chatStatuses: number[] = [];
    let retryAfterHeader: string | null = null;
    for (let i = 1; i <= 6; i += 1) {
      const r = await fetch(`${BASE}/matches/demo/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ text: `Great shot #${i}!` }),
      });
      chatStatuses.push(r.status);
      if (r.status === 429) {
        retryAfterHeader = r.headers.get('retry-after');
      }
    }
    console.log('6-msg /chat burst ->', chatStatuses, 'Retry-After:', retryAfterHeader);
    if (chatStatuses.slice(0, 5).some((s) => s !== 201) || chatStatuses[5] !== 429 || !retryAfterHeader) {
      throw new Error('Chat rate limit assertion failed');
    }

    // 5. Wait 10.5s for sliding window to clear, then test Hinglish abuse -> 422
    await new Promise((r) => setTimeout(r, 10_500));
    const abuseRes = await fetch(`${BASE}/matches/demo/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ text: 'you are a bhosdike' }),
    });
    console.log('Hinglish abuse /chat ->', abuseRes.status);
    if (abuseRes.status !== 422) {
      throw new Error(`Expected 422, got ${abuseRes.status}`);
    }

    // 6. Ask out-of-scope question -> fixed refusal
    const askRes = await fetch(`${BASE}/matches/demo/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ question: 'who won the toss in 2011?' }),
    });
    const askBody = (await askRes.json()) as { answer: string };
    console.log('POST /api/matches/demo/ask ->', askRes.status, JSON.stringify(askBody));

    // 7. 50-client WS load test with mid-stream disconnects
    const ltCode = await runCmd('npx', [
      'tsx',
      'scripts/load-test.ts',
      '--clients',
      '50',
      '--duration',
      '12000',
    ]);
    if (ltCode !== 0) {
      throw new Error(`Load test exited with code ${ltCode}`);
    }
  } finally {
    api.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error('SMOKE TEST FAILED:', err);
  process.exit(1);
});

