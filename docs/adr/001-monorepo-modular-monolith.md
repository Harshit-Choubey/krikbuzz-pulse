# ADR-001: Monorepo Modular Monolith with Shared Contracts

- **Status:** Accepted
- **Context:** Need fast iteration, strict API/Web/WS contract alignment, and clean horizontal scaling across 2+ API replicas without microservice operational overhead.
- **Decision:** Use npm/pnpm workspaces (`packages/shared`, `apps/api`, `apps/web`) with strict layer boundaries inside `apps/api` (Pure Domain `scoring.ts` → Orchestration `matchEngine.ts` → Thin Transport `routes/` & `ws/hub.ts`).
- **Consequences:** Zero type drift, trivial unit testing of domain logic, and straightforward extraction of simulator/AI workers later if needed.
