# Krikbuzz Pulse

A real-time, mobile-first cricket match centre engineered for `<1s` WebSocket updates, stateless multi-replica reconnect replay, atomic over predictions, spam-protected moderated chat, and grounded AI commentary & Q&A.

## Planned Architecture
- **Shared Contracts:** `packages/shared` (TypeScript types, Zod schemas, WebSocket event contracts)
- **API & Realtime Hub:** `apps/api` — Node.js + Express + TypeScript (strict) + native `ws` + `pino` + `prom-client`
- **Client:** `apps/web` — React + Vite + TypeScript + Tailwind CSS (mobile-first, jittered auto-reconnect WS)
- **Database:** PostgreSQL (Prisma ORM + row-level locks) with strict uniqueness constraints & ACID transactions
- **Cache & Scaling:** Redis (Pub/Sub, distributed simulator leader lock, hot replay window, sliding-window Lua rate limiter, ZSET leaderboard)
- **AI Layer:** Async, non-blocking commentary with validation + template fallback, chat moderation (`HTTP 422`), and SQL-grounded Match Q&A
- **Observability & CI:** OpenAPI docs (`/api/docs`), Prometheus metrics (`/metrics`), Vitest, and GitHub Actions

## Repository Structure
- `packages/shared` — Shared TypeScript types, Zod validation schemas, and WS event contracts
- `apps/api` — Express API, native WebSocket hub, ball simulator, and AI workers
- `apps/web` — Mobile-first React client
- `scripts/` — Load testing (500+ client WS fan-out, churn, & reconnect replay)
- `docs/` — Build plan (`docs/build-plan.md`), architecture diagrams, failure modes, and scaling notes
- `nginx/` — Load balancer config for multi-replica WebSocket scaling

## Local Infrastructure
```bash
cp .env.example .env
docker compose up -d
```

