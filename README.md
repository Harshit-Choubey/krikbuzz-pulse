# Krikbuzz Pulse

A real-time, mobile-first cricket match centre engineered for `<1s` WebSocket updates, stateless multi-replica reconnect replay, atomic over predictions, spam-protected moderated chat, and grounded AI commentary & Q&A.

## Live Deployment
- **Frontend (Vercel):** https://krikbuzz-pulse.vercel.app
- **Backend API & WSS (Azure VM + Caddy + Nginx 2-Replica):** https://krikbuzz-pulse.duckdns.org
- **Health / Ready:** https://krikbuzz-pulse.duckdns.org/api/ready
- **OpenAPI Docs:** https://krikbuzz-pulse.duckdns.org/api/docs
- **Prometheus Metrics:** https://krikbuzz-pulse.duckdns.org/metrics

## Architecture
- **Shared Contracts:** `packages/shared` (`@krikbuzz-pulse/shared` — TypeScript types, Zod schemas, `WsServerEvent` contracts)
- **API & Realtime Hub:** `apps/api` — Node.js + Express + TypeScript (strict) + native `ws` + `pino` + `prom-client` (`/metrics`) + OpenAPI (`/api/docs`)
- **Client:** `apps/web` — React + Vite + TypeScript + Tailwind CSS (PWA offline scorecard, Voice Ask, `aria-live="polite"`, jittered WS reconnect)
- **Database:** PostgreSQL 16 (Prisma 7 + `SELECT ... FOR UPDATE` row locks + strict uniqueness constraints)
- **Cache & Coordination:** Redis 7 (`ioredis` — Pub/Sub, Lua-safe simulator leader lock, 400-ball ZSET replay window, Lua sliding-window rate limiter, ZSET leaderboard, `/ask` cache)

See [docs/architecture.md](docs/architecture.md) and [docs/deliverables.md](docs/deliverables.md) for diagrams, failure modes, and rubric verification.

## One-Command Local Run
```bash
cp .env.example .env
docker compose up -d
npm install
npm --workspace=@krikbuzz-pulse/shared run build
npx --workspace=@krikbuzz-pulse/api prisma db push
npx --workspace=@krikbuzz-pulse/api prisma db seed
npm run dev:api
# In a second terminal:
npm run dev:web
```

### Multi-Replica Production Stack (2 API Replicas + Nginx + Web + Postgres + Redis)
```bash
docker compose -f docker-compose.prod.yml up --build -d
```

## Demo Accounts (Seeded)
- **Admin:** `admin@krikbuzz.pulse` / `ChangeMe123!`
- **Fan:** `fan@krikbuzz.pulse` / `FanPass123!`

## Local Docker Benchmark (`scripts/load-test.ts`)
Measured locally against Docker Postgres 16 + Redis 7 (`apps/api/dist/index.js`):
- **50 clients (10 forced disconnects):** `200` balls received, `0` gaps, `0` duplicates, `p50/p95/p99`: `3ms / 4ms / 4ms`
- **500 clients (100 forced disconnects):** `2000` balls received, `0` gaps, `0` duplicates, `p50/p95/p99`: `44ms / 248ms / 265ms`, client loop lag `p99`: `88.67ms` (full output in [docs/load-test-results.txt](docs/load-test-results.txt))

*Note: Localhost Docker benchmarks reflect server/WS fan-out overhead without mobile WAN RTT.*
