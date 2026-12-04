# Performance Report

**No load or latency benchmarks were run** (no production-like database or load
tool in this environment), so no speed-up is claimed. This report records what
changed, the expected cost, and the prioritized backlog.

## Changes

| Change | Effect |
| --- | --- |
| Notification inbox extracted | Notification traffic no longer shares the core API's event loop and connection pool. A slow or failing inbox cannot stall CRM requests (the gateway returns 502/504 for that route only). |
| Notification queries are single-purpose SQL | One indexed list query plus one indexed `count(*)` per call (index `(organization_id, recipient_user_id, read_at, created_at)`), run in parallel. No ORM overhead. |
| Dedicated pool (`NOTIFICATION_DB_POOL_MAX`, default 5) | Bounds the connections the inbox can take. On Supabase, remember total = core pool + service pool. |
| Gateway keep-alive agent (`maxSockets: 256`) | Reuses upstream connections; streams bodies without buffering. |
| `GET /api/v1/health/ready` | Orchestrators can stop routing to an instance whose database is down instead of only checking liveness (audit item P2). |
| Single `.env` lookup walks up from `src`/`dist` | No runtime cost; removes path coupling. |

## Known cost of the new topology

Each notification request now makes one extra internal HTTP call (identity
check against the core API) and passes through the gateway. The database work
per request is the same as before (session lookup, membership lookup, the
notification queries). Expect roughly one additional local-network round trip;
measure p50/p95 before relying on this at scale. Identity is deliberately **not
cached** so revocation stays immediate. If the cost matters, add a very short
cache with explicit invalidation on logout, membership and module changes.

## Backlog (from the existing audit; not done here, with reasons)

| Priority | Item | Why deferred |
| --- | --- | --- |
| P1 | Paginate platform control-panel organization list (`control-panel.controller.ts`) | Changes a response contract consumed by the control-panel UI; needs coordinated frontend work. |
| P2 | Atomic default-pipeline creation / stage positions (partial unique index) | Needs a migration that must first check existing data for duplicates; not safe to auto-apply. |
| P2 | Reduce per-request session + membership lookups | Needs query-plan measurements and invalidation design; a cache can serve stale permissions. |
| P3 | `frontend/src/app/globals.css` is ~8.7k lines with duplicated shells | Visual regression risk without screenshot tests. |
| P3 | Bundle analysis / code splitting | Requires a bundle report; Next already code-splits per route. |

Next.js production build completes successfully; per-route output is in the
build log (`npm run build`).
