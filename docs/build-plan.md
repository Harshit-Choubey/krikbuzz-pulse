# Krikbuzz Pulse — SDE-2 Build Plan

> **Repo:** `krikbuzz-pulse`  
> **Core Principle:** Build one thin live path first (`simulator → Postgres → Redis → WebSocket → screen`), deploy it, then layer features. Every commit should represent a clean, working increment.

---

## Non-Negotiable Architecture Rules

1. **Server Authority:** The server decides everything—score, overs, over-lock, role, and points. The client only renders.
2. **Commit-Before-Broadcast:** Every ball is committed to PostgreSQL inside an ACID transaction (`SELECT ... FOR UPDATE` on the match row) *before* publishing to Redis or WebSockets.
3. **Zero Blocking LLM Calls:** No LLM call ever sits in the critical path of a ball broadcast. Template commentary ships immediately; LLM commentary patches in asynchronously.
4. **Grounded AI Only:** Every number shown by `/ask` or innings summaries comes from deterministic SQL/scoring code, never from LLM generation.
5. **Single Shared Contract:** All request/response Zod schemas, domain types, and WebSocket event payloads live in `packages/shared` (`@krikbuzz-pulse/shared`).

---

## Tech Stack

- **Monorepo:** npm/pnpm workspaces (`apps/api`, `apps/web`, `packages/shared`)
- **Backend:** Node.js LTS, TypeScript (`strict: true`), Express, native `ws`, `zod`, `pino`, `prom-client`
- **Database:** PostgreSQL 16 (Prisma ORM + raw SQL row locks where needed)
- **Cache & Coordination:** Redis 7 (`ioredis`) — Pub/Sub, distributed simulator leader lock, hot replay ZSET, Lua sliding-window rate limiter, ZSET leaderboard, `/ask` response cache
- **Frontend:** React, Vite, TypeScript, Tailwind CSS (mobile-first, `aria-live`, PWA-ready)
- **Testing & CI:** Vitest (unit + real Postgres/Redis integration + contract tests), GitHub Actions
- **Deployment:** Docker Compose (2 API replicas, Caddy/Nginx for HTTPS & `wss://`, Postgres, Redis)

---

## What Was Fixed From the Initial Draft

- **Unified Naming:** Standardized to `krikbuzz-pulse` across repo, Docker containers, DB name, and env.
- **Added `packages/shared`:** Eliminates API/Web type drift; shares `ScoreSnapshot`, `BallFacts`, `WsServerEvent`, and Zod schemas.
- **Stateless Multi-Replica WS Replay:** Replaced per-replica-only in-memory ring buffer with a **Redis Sorted Set (`ZADD` scored by `seq`, capped to last 200 balls) + Postgres fallback (`WHERE seq > $since`)**. Reconnecting to Replica B after Replica A works seamlessly with zero gaps.
- **WS Edge-Case & DoS Hardening:** Validate `since` (`>= 0`, handle `since > lastSeq` or `gameNo` wrap), enforce `maxPayload` (4 KB), Origin check, per-IP connection limits, and `ping`/`pong` zombie reaping.
- **Idempotent Admin `/simulate`:** Added optional `expectedSeq` / `Idempotency-Key` guard so double-clicks cannot bowl two balls.
- **Prediction Status & Settlement Safety:** Added explicit `status` (`OPEN | SETTLED | VOIDED`) so mid-over innings endings void picks cleanly instead of showing `0` points, plus atomic `WHERE status = 'OPEN'` settlement.
- **Leaderboard Scaling:** Backed live leaderboard with a **Redis ZSET** (`ZINCRBY`) with deterministic tie-breaking, avoiding full-table `GROUP BY` scans on every over.
- **Chat Normalization & `/ask` Caching:** Added Unicode `NFKC` + leetspeak normalization before the English/Hinglish word filter, and short-TTL Redis caching for repeated `/ask` queries.
- **Upgraded Load Test:** Scaled `scripts/load-test.ts` from 50 to **500+ concurrent WS clients** with scripted churn, `serverTs` p50/p95/p99 latency tracking, and event-loop lag assertions.

---

## Data Model (PostgreSQL + Prisma)

| Table | Key Columns | Constraints & Indexes |
| --- | --- | --- |
| `users` | `id`, `email`, `name`, `password_hash`, `role` | `UNIQUE(lower(email))`; `role` defaults to `fan` |
| `matches` | `id`, `teams`, `status`, `game_no`, `innings`, `runs`, `wickets`, `legal_balls`, `target`, `last_seq`, `striker`, `non_striker`, `bowler` | `id = 'demo'` seeded |
| `balls` | `match_id`, `seq`, `game_no`, `innings`, `over_no`, `ball_in_over`, `striker`, `non_striker`, `bowler`, `runs_batter`, `extra_type`, `extra_runs`, `is_legal`, `is_free_hit`, `wicket_type`, `player_out`, `commentary`, `created_at` | `PRIMARY KEY (match_id, seq)` |
| `predictions` | `id`, `user_id`, `match_id`, `game_no`, `innings`, `over_no`, `bucket`, `status`, `points`, `created_at`, `settled_at` | `UNIQUE(user_id, match_id, game_no, innings, over_no)` |
| `chat_messages` | `id`, `match_id`, `user_id`, `text`, `created_at` | `INDEX(match_id, id)` |
| `commentary_cache` | `key`, `text`, `created_at` | `PRIMARY KEY(key)` (hash of ball facts) |
| `innings_summaries` | `match_id`, `game_no`, `innings`, `summary`, `highlights` | `UNIQUE(match_id, game_no, innings)` |
| `push_subscriptions` | `id`, `user_id`, `endpoint`, `keys` | `UNIQUE(endpoint)` |

---

## REST API & WebSocket Contract

All errors share one envelope: `{ "error": { "code": "...", "message": "..." } }` across `400`, `401`, `403`, `404`, `409`, `422`, and `429`.

| Endpoint | Auth | Notes |
| --- | --- | --- |
| `GET /api/health`, `GET /api/ready` | None | `health` returns `{"status":"ok"}`; `ready` verifies Postgres + Redis |
| `POST /api/auth/signup`, `/login` | None | Returns JWT + user; ignores any client-supplied `role` |
| `GET /api/matches`, `/:id` | None | Match list and full snapshot with scorecard + win probability |
| `GET /api/matches/:id/balls?since=` | None | Returns `{ "balls": [...] }` with every ball after `seq` |
| `GET /api/matches/:id/leaderboard` | None | Ranked points from Redis ZSET / DB |
| `POST /api/matches/:id/predictions` | Fan | `{innings, over, bucket}` (`0-5`, `6-10`, `11+`); duplicate or locked over returns `409` |
| `GET /api/matches/:id/predictions/me` | Fan | User's picks, status (`OPEN`/`SETTLED`/`VOIDED`), and points |
| `GET / POST /api/matches/:id/chat` | `POST`: Fan | `422` abuse, `429` rate limit (5 msgs / 10s via Redis Lua) |
| `POST /api/matches/:id/ask` | Fan | `{question}` → `{answer}` (SQL-grounded, cached) |
| `POST /api/matches/:id/simulate` | Admin | Bowls next ball; supports optional `outcome` override & `expectedSeq` |

### WebSocket: `/ws?matchId=demo&since=42`

| `type` | Payload |
| --- | --- |
| `ball` | `seq`, `ball` (`BallFacts`), `score` (`ScoreSnapshot`), `serverTs` |
| `commentary` | `ballSeq` (not `seq`), `text`, `serverTs` |
| `leaderboard` | `entries`, `serverTs` |
| `chat` | `message`, `serverTs` |
| `summary` | `gameNo`, `innings`, `summary`, `highlights[3]`, `serverTs` |
| `replay_complete` | `replayedCount`, `latestSeq`, `serverTs` |

---

## Phased Execution Plan

### Phase 1: Skeleton, Shared Contracts & Local Infra
- Monorepo workspaces (`apps/api`, `apps/web`, `packages/shared`) with strict TS, ESLint, Prettier, Vitest.
- `docker-compose.yml` (Postgres 16 + Redis 7 with healthchecks) and `.env.example`.
- `env.ts` validated with Zod (fail-fast on missing/invalid env vars).
- `pino` logger with `requestId` correlation, centralized `errorHandler.ts`, graceful `SIGTERM`/`SIGINT` shutdown.
- Prisma schema, initial migration, and idempotent `seed.ts` (`demo` match, two 11-player squads, admin from env, demo fan).
- `GET /api/health` and `GET /api/ready`.
- CI workflow (`.github/workflows/ci.yml`): install, typecheck, lint, test, build.
- **Done when:** `GET /api/ready` returns `200` against Docker Postgres/Redis and CI is green.

### Phase 2: Pure Scoring & Domain Logic (TDD)
- `services/scoring.ts` with zero DB dependencies:
  - Legal vs. illegal deliveries (`WIDE`, `NO_BALL` add 1 extra + runs, do not increment `legalBalls`, track `isFreeHit`).
  - `BYE` / `LEG_BYE`: team runs + legal ball, not charged to bowler or batter.
  - Strike rotation on odd runs run and end of over.
  - Wickets: next batter selection; `RUN_OUT` not credited to bowler; only `RUN_OUT` / `STUMPED` on wides/no-balls as appropriate.
  - Overs display (`0.5` → `1.0`), run rate & required run rate (handling `0` balls safely), deterministic win probability %.
  - Innings end (`10` wickets, `20` overs, or target passed) → 2nd innings → result.
  - Over runs, bucket mapping (`0-5`, `6-10`, `11+`), points (`10` exact, `3` neighbouring, `0` otherwise).
  - Full scorecard aggregation (batters, bowlers, extras, fall of wickets).
- **Done when:** `vitest` passes all edge cases in `scoring.test.ts`.

### Phase 3: Match Engine, Simulator & Leader Election
- Deterministic seeded `outcome(gameNo, innings, index)` weighted like T20 cricket; engine selects striker/bowler so admin overrides stay consistent.
- `commitBall()` in a single Postgres transaction: `SELECT ... FOR UPDATE` on match row, compute `last_seq + 1`, insert ball, update match state, settle/void predictions if over/innings ended.
- Publish to Redis Pub/Sub & update Redis replay ZSET **only after commit**.
- Redis distributed leader lock (`SET NX PX` + renewal + graceful release on shutdown) so only 1 replica bowls every 2.5s.
- Loop restart (`gameNo + 1`, score reset, `seq` strictly monotonic).
- `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=` (chunked/streamed for large histories).
- **Done when:** 2 API replicas run, 1 holds the lock and bowls, and killing the leader hands over cleanly with zero skipped or duplicate `seq`.

### Phase 4: WebSocket Hub & Stateless Replay
- Upgrade handling with query validation (`wsConnectQuerySchema`), Origin check, `maxPayload: 4096`, and per-match rooms.
- One Redis Pub/Sub subscription per API process (not per socket).
- Stateless replay on `since`: read hot window from Redis ZSET (`ZRANGEBYSCORE`), fall back to Postgres if `since` predates the ZSET window; buffer live events during replay, deduplicate by `seq`, drain backpressure safely, emit `replay_complete`, then switch to live.
- Serialize each broadcast payload once per room; drop slow live consumers (backpressure guard) and reap dead sockets via `ping`/`pong`.
- Client `useMatchSocket` hook: tracks `lastSeq`, reconnects with **exponential backoff + jitter**, wakes on `online` / `visibilitychange`, deduplicates incoming `seq`.
- `scripts/load-test.ts`: **500+ concurrent WS clients**, random disconnects/reconnects, verifies zero `seq` gaps, zero duplicates, event-loop lag < 50ms, and p99 broadcast latency < 1s.
- **Done when:** Load test passes against multi-replica setup with `< 1s` p99 and 0 missed balls.

### Phase 5: Auth & RBAC
- `POST /api/auth/signup` and `/login` with Zod validation and `argon2id` password hashing.
- JWT middleware + `requireRole('admin')`; identical error message for invalid email or password; auth brute-force rate limiting.
- Strict CORS origin, security headers (`helmet`), and JSON body size limits.
- **Done when:** Fan gets `403` on `/simulate`, unauthenticated gets `401`, admin succeeds.

### Phase 6: Predictions & Leaderboard
- Only the next unstarted over is open for predictions.
- Lock match row in Postgres transaction before validating over lock & inserting prediction; `UNIQUE` constraint maps concurrent duplicates to `409`.
- Atomic settlement (`WHERE status = 'OPEN'`) inside `commitBall()` when over ends; mid-over innings end sets `status = 'VOIDED'`.
- Update Redis ZSET leaderboard (`ZINCRBY`) on settlement with deterministic tie-breaker and broadcast `leaderboard` event.
- **Done when:** `Promise.all` with 20 identical requests returns `1 × 201` and `19 × 409`, and a last-millisecond submit cannot beat the over lock.

### Phase 7: Moderated Fan Chat
- Pipeline order: auth → Zod validation (280 chars) → Redis Lua sliding-window rate limit (5 msgs / 10s) → Unicode `NFKC` + leetspeak normalization + English/Hinglish word filter → async LLM moderation check (1.5s timeout, fail-open to word filter) → persist to Postgres → publish via Redis.
- Render chat strictly as plain text (never `dangerouslySetInnerHTML`).
- **Done when:** 6th message in 10s returns `429`, abusive message returns `422` and is never stored.

### Phase 8: Grounded AI Layer
- Unified LLM client (`services/ai.ts`) with `AbortController` timeout, 1 retry, provider fallback, and daily call budget counter.
- **Commentary:** Template line sent immediately with ball; batch uncached balls after each over; validate numbers/names against ball facts before caching & broadcasting `commentary` (`ballSeq`).
- **Ask the Match:** Rule-based matcher for common intents + LLM JSON intent classifier for the rest → SQL query + deterministic template answer → Redis cache per `(matchId, latestSeq, normalizedQuestion)`. Fixed refusal for out-of-scope or prompt-injection attempts.
- **Innings Summary:** Code selects 3 highlights; LLM polishes wording; validated, stored, and broadcast with template fallback.
- **Done when:** Removing `LLM_API_KEY` breaks zero core flows.

### Phase 9: Mobile-First UI
- Login/signup, match list, sticky scoreboard + tabs (`Live`, `Scorecard`, `Predict`, `Leaderboard`, `Chat`, `Ask`).
- Connection status pill, "Go Offline" demo toggle, "Caught up N balls" toast, Admin Chaos Controls (bowl ball / force wicket).
- `aria-live="polite"` on score, full keyboard navigation, visible focus rings, 360px mobile viewport verified.
- Loading, empty, and explicit error states (`401`, `409`, `422`, `429`) on every panel.

### Phase 10: Bonuses (Priority Order)
1. **PWA:** Web manifest, service worker, offline-cached last scorecard with timestamp.
2. **Voice Ask:** Web Speech API (hidden when unsupported).
3. **Wicket Push:** VAPID web push, opt-in button, sent by leader replica only with rate cap.

### Phase 11: Verification, Docs & Submission
- Integration + contract tests in CI against real Postgres & Redis (double-prediction race, over-lock edge, chat burst `429`, WS `?since=` replay).
- Save `scripts/load-test.ts` output to `docs/`.
- Complete `docs/architecture.md` (system diagram, ball commit/broadcast flow, WS replay flow, failure modes table, 100k-fan scaling plan, ADRs).
- Complete `README.md` (live URL, demo/admin credentials, one-command local run, env vars, load-test results).

