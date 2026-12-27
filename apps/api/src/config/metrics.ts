import { Router } from 'express';
import client from 'prom-client';

export const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry });

export const wsActiveConnections = new client.Gauge({
  name: 'krikbuzz_ws_active_connections',
  help: 'Current number of active WebSocket connections',
  registers: [registry],
});

export const wsBroadcastLatencyMs = new client.Histogram({
  name: 'krikbuzz_ws_broadcast_latency_ms',
  help: 'Server-side WebSocket fan-out latency in milliseconds',
  buckets: [1, 5, 10, 25, 50, 100, 250, 500, 1000],
  registers: [registry],
});

export const wsReplayCacheTotal = new client.Counter({
  name: 'krikbuzz_ws_replay_cache_total',
  help: 'Replay cache hits vs misses',
  labelNames: ['result'] as const,
  registers: [registry],
});

export const llmFallbackTotal = new client.Counter({
  name: 'krikbuzz_llm_fallback_total',
  help: 'Count of LLM fallbacks to deterministic templates',
  labelNames: ['feature'] as const,
  registers: [registry],
});

export const metricsRouter = Router();

metricsRouter.get('/metrics', async (_req, res, next) => {
  try {
    res.setHeader('content-type', registry.contentType);
    res.send(await registry.metrics());
  } catch (err) {
    next(err);
  }
});
