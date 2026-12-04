# API Contracts

All browser traffic uses the same-origin prefix `/api/v1`, rewritten by Next.js
to the gateway (`API_PROXY_URL`). Existing URLs, methods, request and response
shapes are unchanged. The complete core route list and behavior notes remain in
[`server/services/core-api/README.md`](../../server/services/core-api/README.md).

## Conventions

- **Auth:** HttpOnly `myr_session` cookie. Tenant selected with the
  `x-organization-id` header; membership is verified server-side on every call.
- **Errors:** `{ "error": { "code": string, "message": string, "details": unknown | null } }`
  on every service and the gateway.
- **Correlation:** send `X-Request-Id` (8-100 chars of `A-Za-z0-9._-`) or let the
  gateway generate one. It is returned in the response header and logged.
- **Unsafe methods** (`POST`, `PATCH`, `PUT`, `DELETE`) from a browser must carry
  an allowed `Origin`; otherwise `403 csrf_rejected`.

## Gateway (`server/gateway`, port 8080)

| Route | Target |
| --- | --- |
| `/api/v1/notifications` and `/api/v1/notifications/*` | notification-service |
| everything else (`/api/v1/*`, `/internal/v1/*`) | core-api |
| `GET /health` | liveness `{ "status": "ok", "service": "gateway" }` |
| `GET /health/ready` | `200 { "status": "ready", "upstreams": { ... } }` or `503 { "status": "degraded", ... }` |

Errors: `400 bad_request` (non origin-form target), `502 bad_gateway`,
`504 gateway_timeout`.

## Notification service (port 4100)

Authenticated as described above; all responses `Cache-Control: no-store`.

| Method and path | Result |
| --- | --- |
| `GET /api/v1/notifications?limit=20` | `200 { data: Notification[], meta: { unreadCount } }`; `limit` 1-50 (default 20), newest first |
| `PATCH /api/v1/notifications/:id/read` | `200 { ok: true }` (idempotent); `404 not_found` if the notification is not the caller's; `400 validation_error` for a malformed id |
| `POST /api/v1/notifications/read-all` | `200 { ok: true, updated: number }` |
| `GET /health` | liveness |
| `GET /health/ready` | database ping: `200 { status: "ready" }` / `503 { status: "unavailable" }` |

```ts
type Notification = {
  id: string; type: "activity_assigned" | "activity_completed" | "member_join_request";
  title: string; body: string; activityId: string | null; resourceId: string | null;
  readAt: string | null; createdAt: string; // ISO-8601
};
```

Errors passed through from the core identity check: `401 unauthorized`,
`404 org_not_found | not_found`, `403 csrf_rejected | organization_suspended |
subscription_required | subscription_expired`, `429`. If the core API cannot be
reached: `503 service_unavailable`.

## Core API additions

| Method and path | Purpose |
| --- | --- |
| `GET /api/v1/tenant-context` | Returns `{ data: { userId, organizationId, role } }` after the global guards pass. Used by other services to authorize a caller. |
| `POST /api/v1/tenant-context` | Same result; used for unsafe downstream requests so the Origin/CSRF check applies. |
| `GET /api/v1/health` | liveness (unchanged) |
| `GET /api/v1/health/ready` | database readiness; `503` if the database does not answer |

`tenant-context` is excluded from tenant audit logging.

## Removed from the core API

`GET /api/v1/notifications`, `PATCH /api/v1/notifications/:id/read` and
`POST /api/v1/notifications/read-all` are no longer served by the core API
process. Callers must go through the gateway. Pointing `API_PROXY_URL` straight
at the core API (the old default) makes these routes return 404.
