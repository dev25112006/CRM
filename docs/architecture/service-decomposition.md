# Service Decomposition

**Status: Strangler migration in progress. The core CRM API remains a modular
monolith; the notification inbox is the first extracted service, fronted by an
API gateway.** See [`ARCHITECTURE.md`](../../ARCHITECTURE.md) for the full
picture and [`docs/migration/MIGRATION_REPORT.md`](../migration/MIGRATION_REPORT.md)
for what changed and why.

## Runtime map and request flow

```text
Browser
  -> Next.js same-origin /api/v1 rewrite            (frontend/)
  -> API gateway                                     (server/gateway/)
       /api/v1/notifications/*  -> notification service   (server/services/notification-service/)
       everything else          -> core CRM API           (server/services/core-api/)
  -> PostgreSQL (one database, logical ownership per service)
```

The core API still authenticates the HttpOnly session cookie, resolves the
selected organization from an active membership, and performs role and
record-level checks. The notification service never inspects sessions itself:
it forwards the caller's session cookie, tenant header and Origin to
`GET|POST /api/v1/tenant-context` on the core API and trusts only that answer.

## Current ownership

| Runtime | Capability and ownership | Persistence |
| --- | --- | --- |
| `frontend/` Next.js app | Browser UI and same-origin API rewrite | None |
| `server/gateway/` | Routing, correlation IDs, upstream timeouts, readiness aggregation | None |
| `server/services/notification-service/` | Notification inbox read/acknowledge API | `notifications` (reads and read-state updates) |
| `server/services/core-api/` NestJS CRM API | Identity, organizations, memberships, CRM records, activities, automations, email outbox, reports, tenant audit logs, settings, billing, platform control panel, notification creation | Existing Prisma schema and PostgreSQL migrations |

Notification **creation** intentionally stays in the core API: rows are written
inside the same database transaction as the activity, membership request or
automation that causes them, with foreign keys to those records. Moving the
writes behind a network call would break that atomicity. A transactional outbox
is the planned path if creation is ever extracted.

Email delivery is disabled for CRM contact messages; they are saved to the
organization outbox and never sent. SMTP is used only for workspace-owner
signup codes.

## Local development and deployment

See [`docs/deployment/LOCAL_DEVELOPMENT_GUIDE.md`](../deployment/LOCAL_DEVELOPMENT_GUIDE.md)
and [`docs/deployment/PRODUCTION_DEPLOYMENT_GUIDE.md`](../deployment/PRODUCTION_DEPLOYMENT_GUIDE.md).

## Data migration

The core API remains the sole owner of the Prisma schema and migrations. Apply
committed migrations in timestamp order with `npm run db:deploy`; never reset a
database. The notification service uses plain SQL on the existing
`notifications` table and adds no schema.

## Remaining strangler work

Identity, organizations, memberships, leads, contacts, companies, deals,
pipelines, activities, automations, reports, audit logs, settings, billing, and
control-panel endpoints still share one NestJS runtime and Prisma owner. They
are tightly coupled by foreign keys and shared transactions (see
[`SERVICE_DEPENDENCY_MAP.md`](SERVICE_DEPENDENCY_MAP.md)) and are not independent
services yet. Next candidates, in order of lowest coupling: audit-log delivery,
then reporting (read-only aggregation). For every future service, first define
an authenticated contract, data ownership, idempotency, observability, and a
rollback plan.
