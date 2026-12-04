# LeadPilot architecture and performance audit

## Audit scope and architecture map

- Frontend: Next.js App Router, React client components, shared API client and workspace context. Feature routes include overview, Leads, Contacts, Companies, Deals, Activities, Vendors, Billing & Invoicing, Automation, Email, Reports, Audit Logs, Settings, Team, Subscription, authentication, and Control Panel.
- Backend: NestJS with 25 controller classes registered through `AppModule`/`HealthModule`, global authentication, organization membership, rate-limit guards, audit and performance interceptors.
- Data: Prisma + PostgreSQL, 46 models. Tenant-owned models commonly include `organizationId`, tenant-aware indexes, and composite tenant foreign keys for membership/record relationships. `Activity.relatedToType/relatedToId` is polymorphic and is validated by the Activities controller because PostgreSQL cannot express that polymorphic FK directly.
- External integrations/configuration categories discovered (names only): PostgreSQL, PayU checkout/status verification, SMTP/Nodemailer, partner API keys and signed partner webhooks, internal provisioning token. Secret values are intentionally omitted.
- No Redis or other shared cache, durable queue/job runner, object-storage adapter, or scheduled-job service was found. This means no cross-tenant cache invalidation or job tenant context currently exists. No speculative cache or queue was introduced without deployment infrastructure.
- All controllers discovered are registered. No duplicate top-level controller prefix was found except the intentional pair of platform partner administration and partner integration controllers under different prefixes.

## Security and tenancy observations

- `AuthGuard` authenticates cookie sessions; `OrgGuard` resolves and verifies the selected active membership, subscription and module permissions. Client `x-organization-id` is checked against the authenticated user membership; it is not accepted as proof by itself.
- CRM reads/writes are scoped by verified `organizationId`; sales-rep ownership restrictions are enforced server-side. Existing API tests assert scoping across Leads, Activities, Contacts, Companies, Deals, Vendors, Reports, Notifications, Audit Logs, Billing, and control-plane boundaries.
- New three-CRM OrgGuard coverage verifies each test user can select only its own tenant. Workspace selection now reloads the shell so tenant-specific client state is not carried into the next CRM.
- There is no PostgreSQL RLS policy set in the schema/migrations. Tenant security is application/Prisma scoped, backed by composite FKs where modeled. Database-level RLS remains a separate infrastructure design task because pooled Prisma connections require correctly managed per-request tenant context and Supabase roles may bypass policies.
- Lead calls now have a one-to-one central `Activity` link with the same `organizationId`; the migration backfills existing call data while preserving the call-specific detail row. Bulk activity updates validate the full tenant-scoped selection inside a transaction before writing.

## Performance baseline and instrumentation

- Previously reported by the project owner, as initial observations: API startup about 138 ms, Prisma initialization about 38 ms, Control Panel request about 908 ms, and Next development compilation about 519 ms. These are not production baselines and are not independently reproducible from the current workspace without running against the deployed environment and its real database.
- Added API request correlation IDs (`X-Request-Id`), structured route latency logs, rolling 200-sample p50/p95/p99 windows by route, hashed Prisma model/operation identifiers for database timing (not SQL text or values), slow-request/query warnings, process RSS/heap/CPU/event-loop sampling, and startup duration logging. SMTP send, PayU verification, and PostgreSQL connection latency are measured under fixed integration labels; logs omit destinations, message bodies, transaction IDs, and credentials.
- Added Next Core Web Vitals collection (TTFB, FCP, LCP, INP, CLS) by allow-listed module name. The receiver validates the input and is rate-limited; it discards page URLs and user/tenant identity.
- The API test suite is not a workload benchmark and does not reveal the slowest production endpoints. No slowest-20 ranking, database query plan, production concurrency, connection saturation, or before/after runtime latency claim is made until representative production/staging telemetry and `EXPLAIN (ANALYZE, BUFFERS)` are collected.
- API production TypeScript build and typecheck are locally verifiable. The frontend production bundle compiles and typechecks, and the production build completed all 22 routes when run outside the restricted sandbox. Inside the sandbox, Next worker processes receive `EPERM` creating generated `.next/server/app` directories; this is an execution-environment restriction, not a reproduced application build failure. Render/Vercel builder behavior has not been checked.

## Current limitations / deferred work

- No real production database connection or Render/Vercel runtime was exercised in this audit. The added LeadCall-to-Activity migration is schema-validated but has not been applied to a database.
- No production query plans, end-to-end browser runs, load tests, or multi-tenant integration tests against a disposable PostgreSQL database were possible from this run. Current three-tenant authorization tests are API unit tests with repository stubs. Production p50/p95/p99 and slowest-20 endpoint/query rankings require representative traffic; telemetry has no production samples yet.
- No Redis cache or background queue was added. Both require a concrete managed service, invalidation/retry policy, and deployment configuration; an in-process cache or ad-hoc background runner would create stale-data and multi-instance correctness risks.
- Integration health checks for PayU/SMTP/partners remain configuration-safe only; no live provider requests were made. There is no external rate-limit/status API for SMTP credentials to be verified without sending a message.

## API route inventory

The route table below lists the 176 HTTP route decorators discovered under `apps/api/src` at audit time. Unless a path starts `/internal/v1`, add `/api/v1` as the prefix. The provisioning exclusions configured in `main.ts` serve the listed internal routes directly, without the API prefix.

| Method | Route |
|---|---|
| GET | `/activities` |
| POST | `/activities` |
| PATCH | `/activities/bulk` |
| DELETE | `/activities/bulk` |
| GET | `/activities/:id` |
| PATCH | `/activities/:id` |
| DELETE | `/activities/:id` |
| GET | `/audit-logs` |
| POST | `/auth/signup` |
| POST | `/auth/signup/resend-otp` |
| POST | `/auth/signup/verify` |
| POST | `/auth/login` |
| GET | `/auth/sessions` |
| DELETE | `/auth/sessions/:sessionId` |
| POST | `/auth/sessions/revoke-others` |
| POST | `/auth/password-reset/request` |
| POST | `/auth/password-reset/confirm` |
| POST | `/auth/account-activation` |
| POST | `/auth/email-verification/resend` |
| POST | `/auth/email-verification/confirm` |
| POST | `/auth/logout` |
| GET | `/auth/me` |
| GET | `/automations` |
| POST | `/automations` |
| PATCH | `/automations/:id` |
| GET | `/automations/:id/runs` |
| DELETE | `/automations/:id` |
| GET | `/billing/current` |
| POST | `/billing/checkout` |
| POST | `/billing/payu/return` |
| GET | `/billing/payment-status/:transactionId` |
| GET | `/billing/payments` |
| POST | `/billing/request-activation` |
| GET | `/companies` |
| POST | `/companies` |
| GET | `/companies/:id` |
| PATCH | `/companies/:id` |
| DELETE | `/companies/:id` |
| GET | `/contacts` |
| POST | `/contacts` |
| POST | `/contacts/import/validate` |
| POST | `/contacts/import` |
| GET | `/contacts/:id` |
| PATCH | `/contacts/:id` |
| DELETE | `/contacts/:id` |
| GET | `/control-panel/access` |
| GET | `/control-panel/security-settings` |
| PATCH | `/control-panel/security-settings` |
| POST | `/control-panel/sessions/:sessionId/revoke` |
| GET | `/control-panel/plans` |
| GET | `/control-panel/plans/:code` |
| GET | `/control-panel/provisioning-requests` |
| POST | `/control-panel/provisioning-requests/:requestId/retry-activation-email` |
| GET | `/control-panel/subscription-activation-requests` |
| POST | `/control-panel/subscription-activation-requests/:requestId/review` |
| GET | `/control-panel/workspace-signups` |
| POST | `/control-panel/workspace-signups/:userId/review` |
| POST | `/control-panel/plans` |
| PATCH | `/control-panel/plans/:code` |
| GET | `/control-panel/organizations` |
| GET | `/control-panel/organizations/admin-search` |
| POST | `/control-panel/organizations` |
| PATCH | `/control-panel/organizations/:organizationId/access` |
| PATCH | `/control-panel/organizations/:organizationId/subscription` |
| PATCH | `/control-panel/organizations/:organizationId/modules` |
| GET | `/control-panel/audit-logs` |
| GET | `/control-panel/audit-logs/export` |
| GET | `/control-panel/organizations/:organizationId/members` |
| GET | `/control-panel/organizations/:organizationId/deals` |
| GET | `/dashboard/summary` |
| GET | `/deals` |
| POST | `/deals` |
| GET | `/deals/:id` |
| PATCH | `/deals/:id` |
| DELETE | `/deals/:id` |
| GET | `/demo-data/status` |
| POST | `/demo-data/load` |
| DELETE | `/demo-data/clear` |
| GET | `/emails` |
| POST | `/emails` |
| GET | `/health` |
| GET | `/invoicing/settings` |
| PATCH | `/invoicing/settings` |
| GET | `/invoicing/dashboard` |
| GET | `/invoicing/customers` |
| GET | `/invoicing/products` |
| POST | `/invoicing/products` |
| PATCH | `/invoicing/products/:id` |
| GET | `/invoicing/invoices` |
| POST | `/invoicing/invoices` |
| GET | `/invoicing/invoices/:id` |
| PATCH | `/invoicing/invoices/:id` |
| POST | `/invoicing/invoices/:id/issue` |
| POST | `/invoicing/invoices/:id/cancel` |
| POST | `/invoicing/invoices/:id/payments` |
| GET | `/invoicing/payments` |
| GET | `/invoicing/receipts` |
| GET | `/invoicing/quotations` |
| POST | `/invoicing/quotations` |
| POST | `/invoicing/quotations/:id/status` |
| POST | `/invoicing/quotations/:id/convert` |
| GET | `/leads` |
| GET | `/leads/follow-up-summary` |
| GET | `/leads/analytics` |
| GET | `/leads/export` |
| POST | `/leads/import/validate` |
| POST | `/leads/import` |
| POST | `/leads` |
| GET | `/leads/assignment-settings` |
| PATCH | `/leads/assignment-settings` |
| POST | `/leads/distribute` |
| POST | `/leads/distribute/preview` |
| PATCH | `/leads/distribute` |
| GET | `/leads/:id` |
| PATCH | `/leads/:id` |
| POST | `/leads/:id/calls` |
| DELETE | `/leads/:id` |
| GET | `/notifications` |
| PATCH | `/notifications/:id/read` |
| POST | `/notifications/read-all` |
| GET | `/organizations/members` |
| GET | `/organizations/roles` |
| POST | `/organizations/roles` |
| GET | `/organizations/members/session-history` |
| POST | `/organizations/members` |
| POST | `/organizations/members/import/validate` |
| POST | `/organizations/members/import` |
| GET | `/organizations/members/export` |
| GET | `/organizations/assignees` |
| PATCH | `/organizations/members/:userId` |
| PATCH | `/organizations/members/:userId/modules` |
| PATCH | `/organizations/members/:userId/transfer-ownership` |
| DELETE | `/organizations/members/:userId` |
| GET | `/organizations/join-requests` |
| POST | `/organizations/join-requests` |
| GET | `/organizations/join-code` |
| GET | `/organizations/membership-requests` |
| PATCH | `/organizations/membership-requests/:userId` |
| GET | `/organizations/modules` |
| GET | `/organizations` |
| POST | `/organizations` |
| GET | `/partner/v1/health` |
| GET | `/partner/v1/summary` |
| POST | `/partner/v1/provision` |
| HEAD | `/partner/v1`
| GET | `/partner/v1/customers/:externalCustomerRef` |
| HEAD | `/partner/v1`
| POST | `/partner/v1/webhooks/subscription` |
| HEAD | `/partner/v1`
| GET | `/control-panel/partners` |
| GET | `/control-panel/partners/:partnerId/credentials` |
| GET | `/control-panel/partners/metrics` |
| POST | `/control-panel/partners` |
| POST | `/control-panel/partners/:partnerId/keys/rotate` |
| POST | `/control-panel/partners/:partnerId/webhook-secret/rotate` |
| POST | `/control-panel/partners/:partnerId/status` |
| PATCH | `/control-panel/partners/:partnerId` |
| POST | `/control-panel/partners/:partnerId/keys/:keyId/revoke` |
| GET | `/control-panel/partners/customers` |
| GET | `/control-panel/partners/events` |
| GET | `/control-panel/partners/usage` |
| POST | `/telemetry/web-vitals` |
| GET | `/pipelines` |
| POST | `/pipelines` |
| PATCH | `/pipelines/:id` |
| POST | `/pipelines/:id/stages` |
| POST | `/internal/v1/tenants/provision` |
| HEAD | `/internal/v1`
| GET | `/internal/v1/provisioning/:requestId` |
| HEAD | `/internal/v1`
| POST | `/internal/v1/provisioning/:requestId/activation-email/retry` |
| HEAD | `/internal/v1`
| GET | `/reports/summary` |
| GET | `/settings` |
| PATCH | `/settings` |
| GET | `/vendors/summary` |
| GET | `/vendors/categories` |
| GET | `/vendors` |
| POST | `/vendors` |
| GET | `/vendors/:id` |
| PATCH | `/vendors/:id` |
| DELETE | `/vendors/:id` |
