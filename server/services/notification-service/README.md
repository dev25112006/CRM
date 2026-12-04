# Notification service

Serves a member's notification inbox. Part of the strangler migration described
in [`ARCHITECTURE.md`](../../../ARCHITECTURE.md).

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/notifications?limit=20` | Newest-first list plus `meta.unreadCount` |
| `PATCH /api/v1/notifications/:id/read` | Mark one of the caller's notifications read |
| `POST /api/v1/notifications/read-all` | Mark all of the caller's notifications read |
| `GET /health`, `GET /health/ready` | Liveness; readiness (database ping) |

Contract details: [`docs/api/API_CONTRACTS.md`](../../../docs/api/API_CONTRACTS.md).

## Responsibilities and boundaries

- **Owns:** reading notifications and setting `read_at` (plain parameterized SQL
  on the `notifications` table, always filtered by organization and recipient).
- **Does not own:** creating notifications (the core API writes them inside the
  transaction that causes them) or the schema (Prisma lives in `core-api`).
- **Authorization:** never reads sessions. It forwards the session cookie,
  `x-organization-id` and `Origin` to the core API's `tenant-context` endpoint
  and fails closed (`503`) if that cannot be answered.

## Layout

```text
src/
  domain/          Notification types, validation, ServiceError
  application/     ports + use cases (list, mark read, mark all read)
  infrastructure/  pg repository, core-API tenant-context client, config, Postgres URL handling
  presentation/    node:http server, routing, error envelope, request IDs
  main.ts          composition root, graceful shutdown
test/              node:test suites (HTTP API with fakes, infrastructure)
```

## Configuration (root `.env`)

| Variable | Default | Notes |
| --- | --- | --- |
| `DATABASE_URL` | required | TLS required when `NODE_ENV=production` |
| `NOTIFICATION_SERVICE_PORT` / `_HOST` | `4100` / `127.0.0.1` (`0.0.0.0` in production) | |
| `CORE_API_URL` | `http://127.0.0.1:4000/api/v1` | |
| `CORE_API_TIMEOUT_MS` | `5000` | |
| `NOTIFICATION_DB_POOL_MAX` | `5` | |

## Commands

```sh
npm run notifications:dev                      # from the repository root
npm run test --workspace @myr-crm/notification-service
npm run build --workspace @myr-crm/notification-service && npm run start --workspace @myr-crm/notification-service
```
