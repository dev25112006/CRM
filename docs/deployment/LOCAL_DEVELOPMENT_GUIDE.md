# Local Development Guide

Requires Node.js 24.15+ (see `.nvmrc`), npm 11, and PostgreSQL 17 (Docker or a
local install).

## First run

```sh
cp .env.example .env            # Windows: Copy-Item .env.example .env
docker compose up -d postgres   # or point DATABASE_URL at your own PostgreSQL
npm install
npm run db:generate
npm run db:deploy               # applies committed migrations; never resets
npm run db:seed                 # local demo data (maya@studionorth.co / password123)
npm run dev
```

Set `DATABASE_URL=postgresql://myrcrm:myrcrm@127.0.0.1:5432/myrcrm` for the
bundled Docker database. **Check `DATABASE_URL` before `db:deploy` or
`db:seed`** - they act on whatever it points to.

`npm run dev` supervises four processes and restarts them on failure:

| Process | Port | Script |
| --- | --- | --- |
| Web (Next.js) | 3000 | `npm run dev:web` |
| Gateway | 8080 | `npm run gateway:dev` |
| Core API | 4000 | `npm run api:dev` |
| Notification service | 4100 | `npm run notifications:dev` |

The web app reaches the backend through `API_PROXY_URL`
(`http://localhost:8080/api/v1`, the gateway). Do not point it at port 4000: the
notification routes are no longer served there.

## Single `.env`

All services and Prisma read the repository-root `.env` (they search upward from
their own folder; Next.js loads it from `frontend/next.config.ts`). Variables
already set in the shell win over `.env`.

## Everything in Docker (optional)

```sh
docker compose --profile stack up --build
```

Starts Postgres, runs migrations, then the core API, notification service,
gateway and web app. It uses development mode with the bundled database.
(The Dockerfiles have not been built in the environment where this migration
was prepared; see the migration report.)

## Checks

```sh
npm run typecheck                                   # web, gateway, core API, notification service
npm run web:test
npm run api:test
npm run test --workspace @myr-crm/gateway --workspace @myr-crm/notification-service
npm run build:all
```

## Health checks

```sh
curl http://127.0.0.1:8080/health/ready            # gateway + upstream readiness
curl http://127.0.0.1:4000/api/v1/health/ready     # core API + database
curl http://127.0.0.1:4100/health/ready            # notification service + database
```

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| Bell shows "Could not reach notifications" | Notification service or gateway is down, or `API_PROXY_URL` points at port 4000. Check `/health/ready` on 8080. |
| `404 Cannot GET /api/v1/notifications` | Request went to the core API directly. Use the gateway. |
| `503 service_unavailable` on notifications | Notification service cannot reach the core API (`CORE_API_URL`) or it timed out (`CORE_API_TIMEOUT_MS`). |
| `403 csrf_rejected` on `PATCH`/`POST` | `Origin` is not `WEB_ORIGIN` (or its localhost/127.0.0.1 twin in development). |
| `DATABASE_URL must enable PostgreSQL TLS` | `NODE_ENV=production` with a non-TLS URL. Use `sslmode=require` or run in development mode. |
| Port already in use | `npm run dev` frees stale listeners on Windows; otherwise stop the old process by PID. |
