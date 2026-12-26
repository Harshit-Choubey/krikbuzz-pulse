# ADR-002: Monotonic `seq` Cursor & Stateless Multi-Replica WS Replay

- **Status:** Accepted
- **Context:** Mobile clients frequently drop and reconnect across load-balanced API replicas. In-memory replay buffers per replica fail when a client reconnects to a different replica.
- **Decision:** Assign a strictly monotonic per-match `seq` inside the PostgreSQL `commitBall()` transaction (`SELECT ... FOR UPDATE`), store the hot window in a Redis Sorted Set (`ZADD` scored by `seq`), and fall back to PostgreSQL (`WHERE seq > $since`) for older gaps while buffering live events until `replay_complete`.
- **Consequences:** Zero missed or duplicate balls across replica failovers and restarts, with bounded memory per replica.
