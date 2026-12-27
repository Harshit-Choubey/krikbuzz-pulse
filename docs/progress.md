# Krikbuzz Pulse — Detailed Development Tracker

> Live status of every phase, micro-task, and commit. Updated as each piece is implemented, verified, and pushed to `origin/main`.

---

## Phase 1: Skeleton, Shared Contracts & Local Infra
- [x] **1.0** Monorepo scaffold, `packages/shared`, `docker-compose.yml`, `docs/build-plan.md`, `docs/deliverables.md`, `docs/adr/` (`feb8136`, `c3e93af`, `8eb0de9`)
- [x] **1.1** Install workspace dependencies & verify `@krikbuzz-pulse/shared` build + typecheck
- [x] **1.2** `apps/api/src/config/env.ts` (Zod fail-fast), `logger.ts` (Pino + `requestId`), `middleware/errorHandler.ts`
- [x] **1.3** `apps/api/prisma/schema.prisma`, `src/db/prisma.ts`, `src/db/redis.ts`, `prisma/seed.ts`
- [x] **1.4** `apps/api/src/routes/health.ts` (`/api/health`, `/api/ready`), `src/index.ts` (Express + graceful shutdown)
- [x] **1.5** `.github/workflows/ci.yml` + `apps/api/Dockerfile` + verify `docker compose up -d` & `/api/ready`

## Phase 2: Pure Scoring & Domain Logic (TDD)
- [x] **2.1** `apps/api/src/services/scoring.ts`: legal/illegal balls (`WIDE`, `NO_BALL`, `BYE`, `LEG_BYE`), `isFreeHit`, `0.5 → 1.0`, run rate, win probability
- [x] **2.2** Strike rotation, wickets, innings end (`10` wkts / `20` overs / target passed), 2nd innings & result
- [x] **2.3** Over runs, bucket mapping (`0-5`, `6-10`, `11+`), points (`10` exact, `3` adjacent, `0` otherwise), full scorecard aggregation
- [x] **2.4** `apps/api/tests/scoring.test.ts` covering every edge case

## Phase 3: Match Engine, Simulator & Leader Election
- [x] **3.1** `apps/api/src/services/ballCache.ts` (Redis Sorted Set hot replay window + pub/sub helpers)
- [x] **3.2** `apps/api/src/services/matchEngine.ts`: `commitBall()` ACID transaction (`SELECT ... FOR UPDATE`), `last_seq + 1`, settle/void predictions, post-commit Redis publish
- [x] **3.3** `apps/api/src/services/simulator.ts`: seeded T20 outcome generator, Redis distributed leader lock (`SET NX PX` + renewal + graceful release), 2.5s interval, loop restart (`gameNo + 1`)
- [x] **3.4** `apps/api/src/routes/matches.ts`: `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=` (`{ balls: [...] }`), `POST /api/matches/:id/simulate`

## Phase 4: WebSocket Hub & Stateless Replay
- [x] **4.1** `apps/api/src/ws/hub.ts`: `/ws?matchId=<id>&since=<seq>`, Origin & `maxPayload` guard, single Redis sub per process, `ping`/`pong` heartbeat, slow-consumer cutoff
- [x] **4.2** Stateless replay flow: Redis ZSET → Postgres fallback while buffering live events → deduplicate by `seq` → `replay_complete` → live
- [x] **4.3** `apps/web/src/hooks/useMatchSocket.ts`: `lastSeq` tracking, exponential backoff + jitter, `online`/`visibilitychange` reconnect
- [x] **4.4** `scripts/load-test.ts`: 500+ concurrent WS clients, mid-stream disconnects, `<1s` p99 latency, 0 missed/duplicate `seq`, event-loop lag check

## Phase 5: Auth & RBAC
- [x] **5.1** `apps/api/src/routes/auth.ts`: `POST /api/auth/signup`, `POST /api/auth/login` (`argon2id`, Zod, ignores client `role`, brute-force throttle)
- [x] **5.2** `apps/api/src/middleware/auth.ts`: JWT Bearer middleware + `requireRole('admin')` (`401`/`403`)
- [x] **5.3** Security hardening: strict CORS origin, `helmet` headers, JSON body limit, `requireRole('admin')` wired on `/simulate`

## Phase 6: Predictions & Leaderboard
- [ ] **6.1** `apps/api/src/routes/predictions.ts`: `POST /api/matches/:id/predictions` (match row lock + `UNIQUE` → `409`), `GET /api/matches/:id/predictions/me`
- [ ] **6.2** Atomic settlement (`WHERE status = 'OPEN'`), mid-over innings end → `VOIDED`
- [ ] **6.3** `GET /api/matches/:id/leaderboard`: Redis ZSET (`ZINCRBY`) + deterministic tie-break + WS `leaderboard` broadcast

## Phase 7: Moderated Fan Chat
- [ ] **7.1** `apps/api/src/middleware/rateLimiter.ts`: Redis Lua sliding-window limiter (`5` msgs / `10s` → `429`)
- [ ] **7.2** `apps/api/src/routes/chat.ts`: `GET` & `POST /api/matches/:id/chat`, Unicode `NFKC` + leetspeak normalization + English/Hinglish filter + LLM check (`1.5s` timeout → `422`), plain-text storage

## Phase 8: Grounded AI Layer
- [ ] **8.1** `apps/api/src/services/ai.ts`: unified Gemini/Groq client (`AbortController` timeout, 1 retry, fallback, daily call budget)
- [ ] **8.2** Async ball commentary + post-over batching + number/name validation + `commentary_cache`
- [ ] **8.3** `apps/api/src/routes/ask.ts`: rule matcher + LLM JSON intent classifier + SQL facts + Redis cache + fixed refusal
- [ ] **8.4** **G2:** Innings summary with 3 code-selected highlights, LLM-worded, validated, stored, broadcast

## Phase 9: Mobile-First UI
- [ ] **9.1** Auth flow (`useAuth.ts`), match list, sticky `Scoreboard.tsx` (`aria-live="polite"`)
- [ ] **9.2** `BallFeed.tsx` (in-place commentary patch), `PredictionCard.tsx`, `Leaderboard.tsx`
- [ ] **9.3** `ChatPanel.tsx`, `AskMatch.tsx`, connection pill, "Go Offline" toggle, "Caught up N balls" toast, Admin Chaos Controls
- [ ] **9.4** 360px mobile & keyboard accessibility verification

## Phase 10: Bonuses (+30 pts)
- [ ] **10.1** **PWA:** Manifest, service worker, offline-cached last scorecard with timestamp
- [ ] **10.2** **Voice Ask:** Browser Speech Recognition (hidden where unsupported)
- [ ] **10.3** **Wicket Push:** VAPID keys, opt-in UI, leader-only push with rate cap

## Phase 11: Verification, Multi-Replica & Submission
- [ ] **11.1** `apps/api/tests/contract.test.ts` (all endpoints, `409` race, `429` burst, WS `?since=` replay against real Postgres + Redis)
- [ ] **11.2** `nginx/nginx.conf` + multi-replica `docker-compose.prod.yml` + `apps/web/Dockerfile` + Prometheus `/metrics` (`prom-client`: active WS connections, broadcast latency histogram, replay cache hit/miss, LLM fallbacks)
- [ ] **11.3** `docs/architecture.md` (Mermaid diagrams, failure modes table, 100k-fan plan) + OpenAPI/Swagger (`/api/docs`) + `README.md` + saved load-test output
- [ ] **11.4** Live VM deployment + Caddy HTTPS/`wss://` + mobile data verification

