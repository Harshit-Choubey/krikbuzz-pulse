# Krikbuzz Pulse — Architecture & Scaling

## System Overview

```mermaid
flowchart LR
  Client["Mobile/Web Client (React + PWA)"] -->|"HTTPS / WSS"| Nginx["Nginx / Caddy LB"]
  Nginx --> API1["API Replica 1 (Express + ws)"]
  Nginx --> API2["API Replica 2 (Express + ws)"]
  API1 <-->|"SELECT ... FOR UPDATE + ACID"| PG["PostgreSQL 16"]
  API2 <-->|"SELECT ... FOR UPDATE + ACID"| PG
  API1 <-->|"Pub/Sub + ZSET Replay + Lua RL + Leader Lock"| Redis["Redis 7"]
  API2 <-->|"Pub/Sub + ZSET Replay + Lua RL + Leader Lock"| Redis
  API1 -.->|"Async Fire-and-Forget"| LLM["Gemini / Groq"]
  API2 -.->|"Async Fire-and-Forget"| LLM
```

## Ball Commit & Stateless Replay Flow

1. **Leader Election:** Each replica attempts `SET lock:sim:demo <token> NX PX 6000` and renews/releases atomically via Lua scripts. Only the leader bowls every 2.5s.
2. **Commit-Before-Broadcast:** `commitBall()` locks the match row (`SELECT ... FOR UPDATE`), computes `last_seq + 1`, inserts the ball, settles/voids predictions (`WHERE status = 'OPEN'`), and commits.
3. **Post-Commit Fan-Out:** Only after Postgres commits does `matchEngine.ts` write to the capped Redis Sorted Set (`match:<id>:balls`, max 400 balls) and publish to `match:<id>:events`.
4. **Stateless Reconnect Replay:** When a client connects to `/ws?matchId=demo&since=<seq>`, `hub.ts` registers the socket into the match room *before* querying `getBallsSince()` (Redis ZSET → Postgres fallback), buffers incoming live events, replays missed balls in chunks, deduplicates buffered events by `seq`, emits `replay_complete`, and switches to live pass-through.

---

## Failure-Mode Matrix

| Failure | Impact | Mitigation in Krikbuzz Pulse |
| --- | --- | --- |
| **PostgreSQL slow/blip** | Ball commit or prediction insert delays | `SELECT ... FOR UPDATE` keeps state consistent; `/api/ready` returns `503`; no phantom WS broadcasts occur on rollback. |
| **Redis down / flush** | Cross-replica Pub/Sub or replay cache miss | `getBallsSince()` falls back to Postgres; `GET /leaderboard` rebuilds into temp ZSET and `RENAMENX` atomically; rate limiter fails open with warning log. |
| **LLM timeout / 429 / missing key** | Commentary or chat moderation delay | `AbortController` timeouts (`1.5s` chat, `4s` commentary), Redis daily budget cap, `validateCommentary()` rejects hallucinations, deterministic templates always ship. |
| **Slow WS client** | Outbound socket buffer grows | `ws.bufferedAmount > 64 KB` closes slow consumer cleanly; client reconnects with exponential backoff + jitter and `?since=<lastSeq>`. |
| **Leader replica crash** | Simulator stops momentarily | Lock TTL (`6s`) expires; surviving replica acquires leader lock and resumes from DB `last_seq + 1` with zero skipped/duplicate `seq`. |

---

## Scaling to 100,000 Concurrent Fans

1. **What breaks first:**
   - **Chat fan-out:** 100k sockets receiving every chat message creates $O(N \times M)$ serialization & TCP writes. *Fix:* Batch/coalesce chat messages into 250ms frames or sample high-volume rooms.
   - **Reconnect storms:** A deploy or network blip causes 100k simultaneous `?since=` reconnects. *Fix:* Jittered exponential backoff (already implemented in `useMatchSocket.ts`), dedicated stateless WS gateway nodes, and CDN/edge caching for `GET /matches/:id` and `GET /balls`.
   - **Single Redis Pub/Sub:** Shard channels by `matchId` across a Redis Cluster and offload read-heavy leaderboard/snapshot endpoints to read replicas.

---

## Architecture Decision Records
- [ADR-001: Monorepo Modular Monolith with Shared Contracts](file:///e:/projects/krikkbuzz/docs/adr/001-monorepo-modular-monolith.md)
- [ADR-002: Monotonic `seq` Cursor & Stateless Multi-Replica WS Replay](file:///e:/projects/krikkbuzz/docs/adr/002-seq-cursor-replay.md)

