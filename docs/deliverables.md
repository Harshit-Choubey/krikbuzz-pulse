# Krikbuzz Pulse — Deliverables & Evaluation Checklist

> Track every mandatory requirement (`M1–M7`), good-to-have (`G1–G2`), bonus (`+30`), and contract assertion against our active development phase.

---

## Scoreboard Summary (100 Base + 30 Bonus)

| Area | Max Pts | Status | Phase Gate |
| --- | --- | --- | --- |
| Auth & Roles (`M1`) | 10 | [x] | Phase 5 |
| Live Feed & Data Model (`M2`) | 12 | [x] | Phase 2–3 |
| Realtime & Replay (`M3` + `G1`) | 20 | [x] | Phase 4 |
| Predictions & Leaderboard (`M4`) | 15 | [x] | Phase 6 |
| Fan Chat (`M5`) | 10 | [x] | Phase 7 |
| AI Features (`M6` + `G2`) | 18 | [x] | Phase 8 |
| Engineering, Tests, Docs & UX (`M7`) | 15 | [x] | Phase 1, 9, 11 |
| Bonuses (PWA, Voice Ask, Wicket Push) | +30 | [x] | Phase 10 |

---

## Required Automated Test Contract

- [x] `GET /api/health` → `{ "status": "ok" }`
- [x] `POST /api/auth/signup` `{ email, password, name }` → `{ "token": "...", "user": { ... } }` (ignores client `role`)
- [x] `POST /api/auth/login` `{ email, password }` → `{ "token": "...", "user": { ... } }` (Bearer token auth)
- [x] `GET /api/matches` → match list
- [x] `GET /api/matches/:id/balls?since=<seq>` → `{ "balls": [...] }` (every ball after `seq`)
- [x] `WebSocket` at `/ws?matchId=<id>&since=<seq>` → JSON messages with `"type": "ball"` and strictly increasing integer `"seq"`
- [x] `POST /api/matches/:id/predictions` `{ innings, over, bucket }` where `bucket` is `"0-5" | "6-10" | "11+"` → `201` (or `409` on duplicate/locked over)
- [x] `GET /api/matches/:id/leaderboard` → ranked leaderboard
- [x] `POST /api/matches/:id/chat` `{ text }` → `201` (or `422` abuse / `429` rate limit)
- [x] `POST /api/matches/:id/ask` `{ question }` → `{ "answer": "..." }`
- [x] `POST /api/matches/:id/simulate` → admin only (`401` no token, `403` fan, `200/201` admin)

---

## Mandatory Deliverables (`M1–M7`)

### M1 — Auth & Roles (10 pts)
- [ ] `argon2id` password hashing
- [ ] Zod validation on signup/login; identical error for wrong email & wrong password
- [ ] JWT Bearer middleware + `requireRole('admin')` enforced on server
- [ ] Brute-force auth throttling, CORS origin lock, security headers, body size limit

### M2 — Live Feed & Data Model (12 pts)
- [ ] `PRIMARY KEY (match_id, seq)` with strictly monotonic `seq`
- [ ] `commitBall()` in ACID transaction with `SELECT ... FOR UPDATE` on match row
- [ ] Legal-balls-only overs (`0.5 → 1.0`), wides/no-balls/byes/leg-byes, strike rotation, wickets, innings transitions
- [ ] Full scorecard (batters, bowlers, extras, fall of wickets) & deterministic win probability

### M3 — Realtime & Multi-Replica Replay (20 pts, includes G1)
- [ ] Native `ws` hub with per-match rooms, `ping`/`pong` zombie reaping, slow-client backpressure cutoff
- [ ] Redis Pub/Sub across **2 API replicas** (1 subscription per process)
- [ ] Stateless replay on `?since=<seq>` via Redis ZSET + Postgres fallback while buffering live events → `replay_complete` → live
- [ ] Client reconnect with exponential backoff + jitter, duplicate `seq` drop
- [ ] `scripts/load-test.ts` passes against live URL (500+ clients, random disconnects, `<1s` p99, 0 missed balls)

### M4 — Predictions & Leaderboard (15 pts)
- [ ] Only next unstarted over is open; match row locked in transaction before checking lock & inserting
- [ ] `UNIQUE(user_id, match_id, game_no, innings, over)` maps concurrent duplicates to `409`
- [ ] Scoring: `10` exact, `3` adjacent (`0-5 ↔ 6-10`, `6-10 ↔ 11+`), `0` otherwise; mid-over innings end sets `VOIDED`
- [ ] Live leaderboard backed by Redis ZSET with fixed tie-breaker, broadcast after each over

### M5 — Fan Chat (10 pts)
- [ ] Pipeline: auth → Zod (280 chars) → Redis Lua sliding window (5 msgs / 10s → `429`) → Unicode `NFKC` + leetspeak normalization + English/Hinglish word filter → LLM check (`1.5s` timeout) → save → publish
- [ ] Abusive messages return `422` and are never persisted
- [ ] Plain-text rendering only (XSS-safe)

### M6 — Grounded AI (18 pts, includes G2)
- [ ] Non-blocking async commentary with number/name validation + immediate template fallback
- [ ] `/ask` uses LLM only for intent classification; SQL fetches all facts; fixed refusal for out-of-scope & prompt-injection; Redis cache per `(matchId, latestSeq, normalizedQuestion)`
- [ ] **G2:** Innings summary with 3 code-selected highlights, LLM-worded, validated, stored, broadcast
- [ ] App works 100% with `LLM_API_KEY` removed

### M7 — Product Quality, Engineering & UX (15 pts)
- [ ] Strict TypeScript + `@krikbuzz-pulse/shared` contracts
- [ ] Unit tests (`scoring.test.ts`) + real Postgres/Redis integration & contract tests in CI
- [ ] Clean incremental Git commit history
- [ ] Mobile-first 360px UI: sticky scoreboard, tabs, `aria-live="polite"`, keyboard nav, loading/empty/error states (`401`, `409`, `422`, `429`), "Go Offline" demo button, Admin Chaos Controls
- [ ] `docs/architecture.md` + `docs/adr/` (`001-monorepo-modular-monolith.md`, `002-seq-cursor-replay.md`) + `README.md` + live HTTPS/`wss://` deployment

---

## Bonus Deliverables (+30 pts)

- [ ] **PWA:** Web manifest, service worker, offline-cached last scorecard with timestamp
- [ ] **Voice Ask:** Browser Speech Recognition (hidden where unsupported)
- [ ] **Wicket Push:** VAPID web push, opt-in button, sent by leader replica only with rate cap

---

## Round-2 Walkthrough Prep Check

- [ ] **How does a reconnecting fan get missed balls?** Sends `?since=<seq>`; server marks socket replaying, buffers live events, replays missed balls in order from Redis ZSET / Postgres in chunks with drain handling, flushes newer buffered events deduplicating by `seq`, emits `replay_complete`, and switches to live.
- [ ] **How do you stop the AI from inventing stats?** LLM never supplies numbers: `/ask` only classifies intent into JSON while SQL + deterministic templates compute/format answers; commentary validates all numbers and player names against `BallFacts` and falls back to templates on mismatch.
- [ ] **What breaks first at 100,000 fans?** Chat fan-out and reconnect storms. Mitigate with chat message batching/sampling, dedicated WS gateway nodes, jittered exponential backoff, and edge/Redis caching for read snapshots.

