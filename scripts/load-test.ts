import { monitorEventLoopDelay } from 'node:perf_hooks';
import { WebSocket } from 'ws';
import type { WsServerEvent } from '@krikbuzz-pulse/shared';

interface CliOptions {
  url: string;
  matchId: string;
  clients: number;
  durationMs: number;
  disconnectRatio: number;
}

function parseArgs(): CliOptions {
  const args = process.argv.slice(2);
  const get = (flag: string, fallback: string): string => {
    const idx = args.indexOf(flag);
    return idx !== -1 && args[idx + 1] ? args[idx + 1]! : fallback;
  };
  return {
    url: get('--url', 'ws://localhost:4000/ws'),
    matchId: get('--matchId', 'demo'),
    clients: Number(get('--clients', '50')),
    durationMs: Number(get('--duration', '15000')),
    disconnectRatio: Number(get('--disconnectRatio', '0.2')),
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx]!;
}

async function run(): Promise<void> {
  const opts = parseArgs();
  const loopMonitor = monitorEventLoopDelay({ resolution: 10 });
  loopMonitor.enable();

  const latencies: number[] = [];
  let gaps = 0;
  let duplicates = 0;
  let totalBallsReceived = 0;
  let activeSockets = 0;
  let stopped = false;

  console.log(
    `Starting WS load test: url=${opts.url} matchId=${opts.matchId} clients=${opts.clients} durationMs=${opts.durationMs}`,
  );

  const clientsState = Array.from({ length: opts.clients }, (_, idx) => ({
    id: idx,
    lastSeq: 0,
    replaying: false,
    ws: null as WebSocket | null,
    didDisconnect: false,
  }));

  const connectClient = (c: (typeof clientsState)[number]): void => {
    if (stopped) return;
    const sinceParam = c.lastSeq > 0 ? `&since=${c.lastSeq}` : '';
    if (c.lastSeq > 0) c.replaying = true;
    const ws = new WebSocket(`${opts.url}?matchId=${encodeURIComponent(opts.matchId)}${sinceParam}`);
    c.ws = ws;

    ws.on('open', () => {
      activeSockets += 1;
    });

    ws.on('message', (data) => {
      let event: WsServerEvent;
      try {
        event = JSON.parse(data.toString()) as WsServerEvent;
      } catch {
        return;
      }

      if (event.type === 'replay_complete') {
        c.replaying = false;
        return;
      }

      if (event.type === 'ball') {
        totalBallsReceived += 1;
        if (c.lastSeq > 0) {
          if (event.seq <= c.lastSeq) {
            duplicates += 1;
            return;
          }
          if (event.seq > c.lastSeq + 1) {
            gaps += 1;
          }
        }
        c.lastSeq = event.seq;

        if (!c.replaying) {
          const latency = Math.max(0, Date.now() - event.serverTs);
          latencies.push(latency);
        }
      }
    });

    ws.on('close', () => {
      activeSockets = Math.max(0, activeSockets - 1);
      if (!stopped && c.didDisconnect) {
        setTimeout(() => connectClient(c), 250);
      }
    });

    ws.on('error', () => {
      ws.terminate();
    });
  };

  for (const c of clientsState) {
    connectClient(c);
  }

  // Trigger forced mid-stream disconnects halfway through
  const disconnectCount = Math.floor(opts.clients * opts.disconnectRatio);
  setTimeout(() => {
    console.log(`Triggering mid-stream disconnect on ${disconnectCount} clients...`);
    for (let i = 0; i < disconnectCount; i += 1) {
      const c = clientsState[i]!;
      c.didDisconnect = true;
      c.ws?.terminate();
    }
  }, Math.floor(opts.durationMs * 0.4));

  await new Promise((r) => setTimeout(r, opts.durationMs));
  stopped = true;

  for (const c of clientsState) {
    c.ws?.close(1000, 'Load test complete');
  }

  loopMonitor.disable();
  latencies.sort((a, b) => a - b);

  const p50 = percentile(latencies, 50);
  const p95 = percentile(latencies, 95);
  const p99 = percentile(latencies, 99);
  const loopLagP99Ms = Math.round((loopMonitor.percentile(99) / 1e6) * 100) / 100;

  console.log('\n--- Load Test Results ---');
  console.log(`Clients:           ${opts.clients} (max concurrent ~${activeSockets})`);
  console.log(`Balls received:    ${totalBallsReceived}`);
  console.log(`Seq gaps:          ${gaps}`);
  console.log(`Seq duplicates:    ${duplicates}`);
  console.log(`Latency p50/p95/p99: ${p50}ms / ${p95}ms / ${p99}ms`);
  console.log(`Client loop lag p99: ${loopLagP99Ms}ms`);

  if (gaps > 0 || duplicates > 0 || p99 >= 1000) {
    console.error('FAILED: Load test thresholds violated.');
    process.exit(1);
  }

  console.log('PASSED: <1s p99 and 0 missed/duplicate seq.');
}

run().catch((err) => {
  console.error('Load test crashed:', err);
  process.exit(1);
});
