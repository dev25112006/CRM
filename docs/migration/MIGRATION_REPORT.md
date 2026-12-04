# Migration Report

Staged ("strangler") migration of the existing CRM. Nothing was rebuilt from
scratch; business logic, database schema, migration history and API contracts
were preserved.

## Scope decision

A full split into one service per CRM domain was proposed and **deliberately not
done**. Evidence ([dependency map](../architecture/SERVICE_DEPENDENCY_MAP.md)):
leads, contacts, companies, deals, pipelines and activities share composite
tenant foreign keys and multi-table transactions; identity/tenancy and
subscription state gate every request. The repository's own
`service-decomposition.md` had reached the same conclusion, and the brief's rules
(no artificial services, no cross-service DB queries, no partially migrated
modules, no data risk) point the same way. The agreed approach was: snapshot,
fix baseline, separate frontend/server, extract one safe service behind a
gateway, document everything.

## Baseline (before any change)

| Check | Result |
| --- | --- |
| Web typecheck / tests / build | pass / 53 pass / pass |
| API typecheck / build | pass / pass |
| API tests | **252 of 254 pass; 2 failing** (`org.guard.spec.ts`) |
| Git | Not a repository -> initialized; baseline commit and tag `baseline-pre-migration` |

The two failures were stale fixtures, not product bugs (see the
[security audit](../architecture/SECURITY_AUDIT.md#changed-test-expectations)).

## What changed

1. **Checkpoint:** `git init`, baseline commit/tag, `.env` and build output excluded.
2. **Baseline fix:** the two `OrgGuard` tests aligned to the module-snapshot contract. No guard code changed.
3. **Frontend/server split** (history preserved with `git mv`):
   - `src/`, `public/`, `next.config.ts`, `tsconfig.json`, Vitest config -> `frontend/` (`@myr-crm/web`).
   - `apps/api` -> `server/services/core-api` (package renamed `@myr-crm/core-api`; Prisma schema and all migrations untouched).
   - Root `package.json` is now a workspace root. Old scripts still work (`dev`, `start`, `build`, `typecheck`, `test`, `api:*`, `db:*`); `typecheck`/`test` now cover every workspace; `web:*`, `gateway:dev`, `notifications:dev`, `build:all` were added.
   - One root `.env` is still used: services and Prisma search upward for it; `frontend/next.config.ts` loads it for Next.js. Relative `.env` paths in `prisma.config.ts`, `seed.ts` and the admin scripts were adjusted.
4. **Notification service** (`server/services/notification-service`, clean-architecture layers, plain `pg`): same three endpoints, same JSON, same validation. The core API's `NotificationsController` was removed (not duplicated); its three tests were ported.
5. **Core API additions:** `GET|POST /api/v1/tenant-context` (identity for other services; excluded from audit logs) and `GET /api/v1/health/ready`.
6. **Gateway** (`server/gateway`): routing, correlation IDs, timeouts, structured errors, readiness aggregation.
7. **Runtime scripts:** `scripts/dev-all.mjs` and `scripts/start-all.mjs` now supervise core API, notification service, gateway and web.
8. **DevOps:** Dockerfiles in `infrastructure/docker/`, optional `stack` profile in `docker-compose.yml` (default `docker compose up -d postgres` unchanged), `.dockerignore`, CI updated (adds `db:generate`, all workspaces).
9. **Cleanup:** see the [cleanup report](CLEANUP_REPORT.md).
10. **Docs:** this set, plus README, `render.md` and `service-decomposition.md` updates.

## Behavior and configuration changes to know about

- `API_PROXY_URL` must now point to the **gateway** (`http://localhost:8080/api/v1`). Pointing it at the core API makes the notification routes 404. The local `.env` and `.env.example` were updated; the Render value must be updated too (see the production guide).
- `TRUST_PROXY_HOPS` must be the previous value **+1** (the gateway is a hop).
- The Render build command is now `npm ci --include=dev && npm run db:generate && npm run build:all`.
- Next.js no longer reads `.env` from the repository root by default; `next.config.ts` loads it explicitly.

## Verification performed

Environment: Windows, Node 24.14.1 (the project asks for 24.15; `npm` prints engine warnings, as before).

| Check | Result |
| --- | --- |
| `npm run typecheck` (web, gateway, core API, notification service) | pass |
| Core API tests | 256 / 256 (baseline 254 minus 3 ported notification tests, plus tenant-context 2 and health 3) |
| Notification service tests | 14 / 14 |
| Gateway tests | 6 / 6 |
| Web tests | 53 / 53 |
| `npm run build:all` (Next.js production build + three TypeScript builds) | pass |
| `npm ci --dry-run` against the regenerated lockfile | pass |
| `prisma migrate deploy` of all migrations on an **empty** PostgreSQL 17 | pass |
| Seed + login through gateway | pass |
| Full chain browser path (Next.js `next start` -> gateway -> notification service -> core API) | list/mark-read/read-all, 401/404/400/403 paths, CSRF rejection, cross-member isolation, session revocation, no audit noise: all pass |
| `npm start` (production supervisor) and `npm run dev` (dev supervisor) | all four processes healthy |
| Readiness during a database outage | core API 503, notification service 503, gateway `degraded`; liveness still 200 |

All runtime verification used a **disposable local PostgreSQL cluster** created
and deleted for this purpose. The `DATABASE_URL` in the checkout's `.env`
points at a hosted Supabase database and was never contacted by these tests; no
data in the user's local `myrcrm` database was changed (one scratch schema was
created and dropped during an abandoned approach).

## Not verified / limitations

- **Docker:** not installed here. Dockerfiles and the compose `stack` profile are unbuilt; YAML syntax was validated only.
- **Render:** the deployment itself was not exercised.
- **Browser UI:** the bell popover was not driven in a real browser; its component tests pass and the same HTTP calls were verified through the Next.js proxy.
- **Other CRM workflows** (lead conversion, pipeline, reports, billing, PayU): their code was not modified; they are covered by the existing unit tests. They were not re-run end to end beyond sign-in and `GET /leads`.
- **Load/latency:** not measured.
- **Clean-architecture refactor of the core API:** deliberately not performed. Its controllers (up to ~1,600 lines) mix HTTP, validation and Prisma access; reorganizing them into domain/application/infrastructure layers without end-to-end tests for each workflow would risk silent behavior changes. Recommended as incremental work, one module at a time, starting with `pipelines` (small, with a known race).

## Remaining recommendations

1. Build and smoke-test the Docker images in CI.
2. Add end-to-end role/workflow tests (Playwright) before extracting more modules.
3. Add PostgreSQL row-level security and a restricted DB role for the notification service.
4. Introduce a transactional outbox, then extract audit-log delivery and reporting.
5. Work through the [performance backlog](../architecture/PERFORMANCE_REPORT.md).
6. Resolve the missing `/advance-solution-*.svg` assets.
