# Security Audit (migration scope)

Scope: what the architecture migration changed or could have weakened. It
supplements [`docs/security-audit-2026-11-23.md`](../security-audit-2026-11-23.md)
and the security sections of [`docs/CRM_CODEBASE_AUDIT_2026-11-21.md`](../CRM_CODEBASE_AUDIT_2026-11-21.md);
it is not a penetration test.

## Controls preserved (verified end to end)

Verified on a throwaway PostgreSQL cluster with the real migrations, the real
seeded login, and the full chain Next.js -> gateway -> notification service ->
core API:

| Control | Evidence |
| --- | --- |
| Missing session -> 401 | `unauthorized` / "Missing session cookie" |
| Revoked session rejected immediately | logout, then `/notifications` -> 401 (no caching of identity) |
| Active membership required | unknown organization id -> 404 |
| Tenant header required | no `x-organization-id` -> 404 `org_not_found` |
| CSRF / Origin check on mutations | `PATCH` with `Origin: http://evil.example` -> 403 `csrf_rejected`; state unchanged |
| Recipient isolation | another member's notification -> 404 on mark-read, row untouched |
| Input validation | `limit` outside 1-50 or repeated -> 400; non-UUID id -> 400; malformed percent-encoding -> 400 |

Automated: 14 notification-service tests, 6 gateway tests, 256 core API tests
(including the OrgGuard tenant-isolation tests), 53 web tests.

## Design decisions that protect security

- **One authority.** The notification service does not read sessions or
  memberships. It asks the core API (`tenant-context`), so suspension,
  subscription expiry, module gates and revocation behave identically.
- **Least privilege forwarding.** Only the `myr_session` cookie, the tenant
  header and `Origin` are forwarded - not the full cookie jar or other headers.
- **CSRF parity.** Unsafe downstream requests are verified with `POST` so the
  core API's existing Origin check runs; a `GET`-only check would have silently
  dropped CSRF protection for `PATCH`/`POST` notification routes.
- **Fail closed.** Identity-service errors, timeouts or malformed replies yield
  503, never an implicit allow.
- **Gateway request-target validation.** Only origin-form targets are proxied
  (`//host/...` is refused) and the upstream URL is rebuilt from the configured
  origin, preventing the proxy being steered to another host. Hop-by-hop headers
  are stripped.
- **No new secrets.** Services use the existing `DATABASE_URL`; no
  service-to-service token was needed because callers present the end user's
  own credentials. Production TLS for PostgreSQL is enforced in the new service
  exactly as in the core API.
- **No audit noise.** `tenant-context` is excluded from tenant audit logs so
  identity checks do not create `CREATE` audit events.

## Findings and residual risks

| # | Severity | Finding | Action |
| --- | --- | --- | --- |
| 1 | Medium | **Client IP / rate limiting.** The gateway appends the connecting address to `X-Forwarded-For`, so it is one more trusted hop: `TRUST_PROXY_HOPS` must be the previous value + 1. A wrong value makes IP-keyed rate limits too lax or too strict. | Documented in `.env.example` and the production guide; the compose stack sets `2` (Next.js + gateway). |
| 2 | Medium | Tenant isolation remains application-enforced; no PostgreSQL RLS (pre-existing). | Recommended in DATABASE_OWNERSHIP.md. Not changed. |
| 3 | Low | The notification service and gateway have no CORS handling; cross-origin direct calls are unsupported (pre-existing behavior: the core API sent no credentials-capable CORS headers either). | Keep same-origin `/api/v1`. |
| 4 | Low | The notification service must not be exposed publicly. It still authenticates every request, so exposure is not a bypass, but it adds attack surface. | Bind to loopback / private network (default in `npm start`). |
| 5 | Low | Local compose uses development credentials (`myrcrm/myrcrm`) and `NODE_ENV=development`. | Local only; production guide uses TLS and secrets. |
| 6 | Info | `.env` in this checkout points `DATABASE_URL` at a hosted Supabase database. Nothing in this migration touched it; all verification used a disposable local cluster. | Keep `.env` out of Git (already ignored); rotate if it was ever shared. |
| 7 | Info | `src/proxy.test.ts` and billing receipts reference `/advance-solution-*.svg` / `/leadpilot-advance-solution.svg`, which do not exist in `frontend/public`. | Pre-existing; not changed. |
| 8 | Info | The `postgres-url.ts` connection-string helper is copied from the core API. | Move to a shared package when a third consumer appears. |

## Changed test expectations

Two `OrgGuard` tests were already failing before the migration. The guard
deliberately uses the organization's `enabledModules` snapshot (its code comment
explains that re-deriving from the plan discarded administrator grants). The
fixtures were updated to that contract; no guard logic was changed, and the
guard still denies disabled modules (`module_disabled`) and cross-tenant access.
