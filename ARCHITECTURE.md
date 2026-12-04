# Architecture

LeadPilot (MYR CRM) is a multi-tenant SaaS CRM. This document describes the
architecture **as it exists after the staged migration**, why it stops where it
does, and where it should go next. Detail lives in
[`docs/architecture/`](docs/architecture/).

## Summary

| Before | After |
| --- | --- |
| One npm workspace: Next.js app at the repository root, NestJS API in `apps/api` | Separated `frontend/` and `server/` trees with one npm workspace root |
| Next.js proxied `/api/v1` straight to one API process | Next.js -> **gateway** -> core API or **notification service** |
| All backend capability in one runtime | Core CRM API (modular monolith) plus one extracted service |
| Plain `/api/v1/health` liveness only | Liveness and database-backed readiness on every backend process |

The core CRM API was deliberately **not** split into many services. Its modules
share one Prisma schema, composite tenant foreign keys and multi-table
transactions (lead conversion, activity completion, member approval,
subscription changes). Splitting them would turn those transactions into
distributed ones and break tenant guarantees; see
[`SERVICE_DEPENDENCY_MAP.md`](docs/architecture/SERVICE_DEPENDENCY_MAP.md).

## Repository layout

```text
.
├── frontend/                       Next.js 16 App Router app (@myr-crm/web)
│   ├── src/app, src/lib            routes, components, centralized API client (src/lib/api-client.ts)
│   └── public/
├── server/
│   ├── gateway/                    reverse proxy: routing, correlation IDs, timeouts (@myr-crm/gateway)
│   └── services/
│       ├── core-api/               NestJS modular monolith + Prisma schema/migrations (@myr-crm/core-api)
│       └── notification-service/   notification inbox (@myr-crm/notification-service)
├── infrastructure/docker/          service and frontend Dockerfiles
├── docker-compose.yml              Postgres (default) + optional full local stack (--profile stack)
├── scripts/                        dev-all.mjs, start-all.mjs (supervisors)
├── docs/                           architecture, api, migration, deployment
└── .github/workflows/ci.yml
```

The reference layout in the migration brief also proposed `database/`,
`server/shared/` and `frontend/packages/*`. They were not created: Prisma
migrations must stay beside `schema.prisma` and `prisma.config.ts` (moving them
risks the migration history), there is no code shared between services yet, and
the frontend has a single app. Add them when a second consumer exists.

## Runtime topology

```text
Browser ──> Next.js :3000 ──rewrite /api/v1──> Gateway :8080 ─┬─> Core API :4000 ──> PostgreSQL
                                                              └─> Notification service :4100 ──> PostgreSQL
                                                                        │
                                                                        └─ GET|POST /api/v1/tenant-context ──> Core API
```

- **Gateway** routes by path prefix (`/api/v1/notifications` -> notification
  service, everything else including `/internal/v1/*` -> core API), injects or
  validates `X-Request-Id`, appends the client address to `X-Forwarded-For`,
  applies an upstream timeout (504/502 JSON errors), streams bodies unchanged
  (payment callbacks need the raw body), and rejects absolute-form targets.
- **Core API** owns identity, tenancy, every CRM record, billing, platform
  control panel and the Prisma schema. It exposes `tenant-context` so other
  services reuse its guards instead of re-implementing authorization.
- **Notification service** (clean architecture: `domain`, `application`,
  `infrastructure`, `presentation`) lists and acknowledges a member's
  notifications with plain parameterized SQL.

## Service communication

- REST over HTTP inside the private network; JSON error envelope
  `{ "error": { "code", "message", "details" } }` is identical across services.
- Correlation: `X-Request-Id` is generated at the gateway, forwarded to every
  upstream call and returned to the caller; every service logs it as JSON.
- Timeouts everywhere (`GATEWAY_UPSTREAM_TIMEOUT_MS`, `CORE_API_TIMEOUT_MS`);
  the notification service retries only the idempotent identity check, once.
- No cross-service imports and no shared mutable code. No message broker: there
  is no asynchronous workflow today that needs one.

## Security model (unchanged, centralized)

Authentication, active-membership checks, workspace status, subscription and
module gates still run in the core API's global guards on every request,
including the identity check made on behalf of the notification service. Unsafe
methods are verified with `POST` so the existing Origin/CSRF check still applies.
Details: [`SECURITY_AUDIT.md`](docs/architecture/SECURITY_AUDIT.md).

## Data

One PostgreSQL database; the core API owns the schema and all migrations. The
notification service reads and updates `notifications` rows addressed to the
caller; creation stays in the core API inside the originating transaction.
Details: [`DATABASE_OWNERSHIP.md`](docs/architecture/DATABASE_OWNERSHIP.md).

## Document index

- [CRM microservices overview](docs/architecture/CRM_MICROSERVICES_OVERVIEW.md)
- [Service dependency map](docs/architecture/SERVICE_DEPENDENCY_MAP.md)
- [Database ownership](docs/architecture/DATABASE_OWNERSHIP.md)
- [API contracts](docs/api/API_CONTRACTS.md)
- [Security audit](docs/architecture/SECURITY_AUDIT.md)
- [Performance report](docs/architecture/PERFORMANCE_REPORT.md)
- [Migration report](docs/migration/MIGRATION_REPORT.md), [cleanup report](docs/migration/CLEANUP_REPORT.md)
- [Local development](docs/deployment/LOCAL_DEVELOPMENT_GUIDE.md), [production deployment](docs/deployment/PRODUCTION_DEPLOYMENT_GUIDE.md), [rollback](docs/deployment/ROLLBACK_GUIDE.md)
