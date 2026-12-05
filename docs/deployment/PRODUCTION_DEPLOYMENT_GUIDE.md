# Production Deployment Guide

The deployment shapes below keep one PostgreSQL database and apply migrations
with `prisma migrate deploy` only.

## A. Single Render web service (existing deployment)

Follow [`render.md`](render.md) with these changes introduced by the migration:

- Build command:
  ```sh
  npm ci --include=dev && npm run db:generate && npm run build:all
  ```
- Start command: `npm run start` (unchanged). It now starts, in order, the core
  API (4000), the notification service (4100), the gateway (8080), then Next.js
  on Render's `PORT`. Services bind to `127.0.0.1`.
- Set `API_PROXY_URL=http://127.0.0.1:8080/api/v1` **at build time** (it is baked
  into the Next.js rewrite). Leaving the old `http://127.0.0.1:4000/api/v1`
  makes notification routes return 404.
- Health check path: `/api/v1/health` (still served by the core API through the
  gateway). `/health/ready` on port 8080 reports upstream readiness.
- Pre-deploy / build step for migrations: `npm run db:deploy` (unchanged).
- `TRUST_PROXY_HOPS` must equal the number of trusted proxies between the
  client and the core API, and the gateway is now one of them. Use your previous
  value **+ 1** (for example Render load balancer -> Next.js -> gateway -> core
  API is 3 when each hop forwards `X-Forwarded-For`). Confirm by calling a
  rate-limited route and checking which address is recorded; a wrong value
  breaks IP-based rate limiting.
- New optional variables (defaults are correct for this shape):
  `GATEWAY_PORT`, `NOTIFICATION_SERVICE_PORT`, `CORE_API_URL`,
  `CORE_API_TIMEOUT_MS`, `GATEWAY_UPSTREAM_TIMEOUT_MS`, `NOTIFICATION_DB_POOL_MAX`.
- Connection budget: core API Prisma pool (maximum 5) plus up to
  `NOTIFICATION_DB_POOL_MAX` (default 5) connections to Supabase. Check your
  pooler limits.

## B. Separate services (containers)

Images are defined in `infrastructure/docker/` and built from the repository
root:

```sh
docker build -f infrastructure/docker/service.Dockerfile \
  --build-arg WORKSPACE=@myr-crm/core-api --build-arg SERVICE_DIR=server/services/core-api -t myr-crm-core-api .
docker build -f infrastructure/docker/service.Dockerfile \
  --build-arg WORKSPACE=@myr-crm/notification-service --build-arg SERVICE_DIR=server/services/notification-service -t myr-crm-notifications .
docker build -f infrastructure/docker/service.Dockerfile \
  --build-arg WORKSPACE=@myr-crm/gateway --build-arg SERVICE_DIR=server/gateway -t myr-crm-gateway .
docker build -f infrastructure/docker/frontend.Dockerfile \
  --build-arg API_PROXY_URL=http://gateway:8080/api/v1 -t myr-crm-web .
```

> These Dockerfiles and `docker-compose.yml`'s `stack` profile were validated
> for YAML syntax only; Docker was not available where the migration was
> prepared. Build and smoke-test them in CI or a staging host before relying on
> them.

Run order and wiring:

1. Database reachable with TLS (`sslmode=require`). Run
   `npx prisma migrate deploy` once per release from the core-api image
   (`DIRECT_URL` for pooled databases).
2. `core-api`: `NODE_ENV=production`, `DATABASE_URL`, `WEB_ORIGIN` (https),
   `TRUST_PROXY_HOPS`, plus the secrets listed in `.env.example`. Health:
   `GET /api/v1/health/ready`.
3. `notification-service`: `DATABASE_URL`, `CORE_API_URL=http://core-api:4000/api/v1`.
   Health: `GET /health/ready`. Keep it on the private network.
4. `gateway`: `CORE_API_ORIGIN`, `NOTIFICATION_SERVICE_ORIGIN`. Health: `GET /health`
   and `/health/ready`.
5. `web`: built with `API_PROXY_URL` pointing at the gateway.

Only the web app (and, if used, the provisioning/partner/payment callback
paths) should be public. `/internal/v1/*` is routed by the gateway to the core
API and is protected by `CRM_PROVISIONING_TOKEN`; restrict it at the edge if the
central backend is on a private network.

## C. Hostinger Ubuntu VPS

For an all-in-one VPS deployment with Nginx, systemd, the `deploy` user,
`lpilot.appmyr.com`, and GitHub Actions auto-deploy after CI, follow
[`hostinger-vps.md`](hostinger-vps.md).

## Graceful shutdown

Gateway and notification service handle `SIGTERM`/`SIGINT`: stop accepting
connections, close idle ones, close the database pool, exit (forced after 10 s).
The core API behaves as before.

## Observability

Gateway and notification service write one JSON line per request to stdout with
`requestId`, route, status and duration (health probes are not logged). Search
by `requestId` across services; the id is also returned in `X-Request-Id`.
No metrics or tracing backend was added.

## Post-deploy checks

1. `GET /health/ready` on the gateway -> `200` with every upstream `up`.
2. Sign in; open the notification bell; mark one notification read.
3. Confirm a payment callback still reaches `/api/v1/billing/payu/return`.
