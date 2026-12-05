# LeadPilot

A modular, multi-organization SaaS CRM. This repository follows the project
master prompt supplied in chat. Treat this README and `frontend/AGENTS.md` as the
persistent project context; keep the status and change log current after each
implementation change.

## Product and architecture

- Build a secure, responsive CRM for multiple organizations in one application.
- Use a strangler migration. The repository is split into `frontend/` (Next.js)
  and `server/` (API gateway, core CRM API, and extracted services). Do not
  describe the remaining core API modules as independent services until their
  runtime and data ownership are extracted. See
  [`ARCHITECTURE.md`](ARCHITECTURE.md).
- Required stack: Next.js App Router, React, strict TypeScript, NestJS REST API
  under `/api/v1`, Prisma, PostgreSQL, and npm workspaces. Add Redis/BullMQ,
  email integration, and other infrastructure when their modules require them.
- Adapt to the existing repository layout. The web app is in `frontend/`; the
  core API is in `server/services/core-api/`; the gateway is in `server/gateway/`;
  the notification service is in `server/services/notification-service/`.
- Build incrementally. A page is not complete until its API behavior,
  persistence, validation, authorization, tenant isolation, tests, and docs are
  handled. Never claim production readiness before the checks actually pass.

## Standing security and tenancy rules

- An organization is the tenant boundary. Every tenant-owned record must carry
  an organization ID.
- Derive the user ID from a verified server-side session. A body, query value,
  browser state, or organization ID alone never proves access.
- Treat the requested organization ID only as a selector. Verify the user's
  active membership for every protected request and scope all reads and writes
  to that verified organization.
- Validate that every related record and assignment target belongs to the same
  organization. A record ID alone is never sufficient authorization.
- Enforce permissions in the API. Deny by default, avoid mass assignment, and
  do not expose credentials, session secrets, or another tenant's data.
- Preserve historical records with archival/soft deletion where appropriate.
  Do not reset databases or create destructive migrations to fix problems.

## Developer ownership

This workspace is operating as **Developer 1**. Developer 1 owns Modules 1–8:

1. Authentication and security
2. Organization and multi-tenancy
3. User and role management
4. Dashboard data/API dependencies, coordinated with the dashboard owner
5. Leads
6. Contacts
7. Companies
8. Deals and pipelines

Developer 1 coordinates the initial database architecture and shared
authentication, tenant-isolation, and API contracts. Modules 9–15 (activities,
automation, email, reports, notifications, audit logs, and settings) belong to
Developer 2. Coordinate shared contracts when Developer 2 is available; owner-
approved work may proceed when they are unavailable, with assumptions recorded.

The initial roles are Organization Owner, Admin, Sales Manager, Sales
Representative, and Read-only User. The backend permission matrix is in
[`docs/architecture/role-permission-proposal.md`](docs/architecture/role-permission-proposal.md);
unresolved policy choices must remain visible rather than being silently
treated as agreed.

## Local development

Use Node.js **24.15.0** or newer within the 24.x line, as required by
`package.json` and `.nvmrc`. On Windows, select that version in your Node
version manager before running `npm install`.

Copy `.env.example` to `.env`, then start PostgreSQL and initialize the API
database:

```sh
docker compose up -d postgres
npm install
npm run db:generate
npm run db:deploy
npm run db:seed
```

Start everything (web on 3000, gateway on 8080, core API on 4000, notification
service on 4100) with one command: `npm run dev`. Individual processes:
`npm run dev:web`, `npm run gateway:dev`, `npm run api:dev`, and
`npm run notifications:dev`. Workspace-owner signup requires a one-time code delivered
to the email address used at signup. Configure `SMTP_HOST`, `SMTP_PORT`,
`SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM` in `.env`.
Teammates create accounts, request workspace access with a unique join code,
and wait for an Owner/Admin to approve them. The web app proxies same-origin
`/api/v1` requests to the gateway; set `API_PROXY_URL` when the gateway is not at
`http://localhost:8080/api/v1`. Useful checks:

```sh
npm run typecheck      # web, gateway, core API, notification service
npm run web:test
npm run api:test
npm run test --workspace @myr-crm/gateway --workspace @myr-crm/notification-service
npm run build:all
```

The local seed account is `maya@studionorth.co` / `password123`; never use it
outside local development. Database setup details and current API routes are in
[`server/services/core-api/README.md`](server/services/core-api/README.md).
The local-only `DEMO-CREDENTIALS.local.md` file also keeps these sign-in details
in this workspace and is excluded from Git.

## Current implementation status

The repository is in an incremental strangler migration and is not
production-ready. See
[`docs/architecture/service-decomposition.md`](docs/architecture/service-decomposition.md)
for the current service map, ownership, local workflow, and remaining migration.

- The web UI has dashboard and CRM module pages, sign-in/sign-up and account
  recovery forms, and a Team & access screen.
- The workspace dashboard now loads tenant-scoped lead, deal, and activity
  summaries and live deal/activity records through the authenticated API. It no
  longer presents hard-coded preview metrics as real CRM data.
- The NestJS API is the authenticated CRM gateway and still owns identity,
  organizations, memberships, CRM records, activities, automation, reports,
  notifications, audit logs, settings, billing, and the persisted email outbox.
- New workspace-owner signups require an emailed one-time code before their
  account and owner membership become active; they do not require platform-admin
  signup approval. SMTP settings are required for delivery. Teammates continue
  to request access using their workspace's unique join code; Owners/Admins
  review requests in Team & access, with in-app notifications and member
  details.
- PostgreSQL/Prisma persistence covers users, organizations, memberships,
  expiring sessions, password-reset and signup-verification tokens, workspace join codes, notifications,
  and shared rate-limit buckets. Workspace-owner signup creates a pending
  Owner/workspace for platform review; teammate signup creates an account that
  can request access with a workspace join code. Organization selection is
  checked against active membership on protected API requests.
- Authentication includes per-route database-backed rate limits and HttpOnly
  SameSite session cookies (Secure in production) with same-origin checks on
  unsafe requests. Signup does not require email verification. Email delivery
  and password reset by email are currently disabled.
- The non-production seed provides the platform-admin login
  `admin@myrcrm.local` / `MyrAdmin123!` for `/control-panel`. Production does
  not create this demo account; configure `PLATFORM_ADMIN_EMAIL` with the
  address of one existing active account to grant platform-admin access.
  Customer workspace Owners/Admins remain separate and cannot access other
  workspaces' records or team details.
- Organization Owners and Admins can review teammate join requests, view and
  change member roles, remove members, and transfer ownership. Owner invariants
  are guarded transactionally and by a database partial unique index. Sales
  Managers get a tenant-scoped names-only assignee directory for team activities.
  Owners/Admins can access every CRM module; other roles start with no module
  grants and receive only workspace-available modules explicitly assigned by
  an Owner/Admin.
- Leads, contacts, companies, deals, and pipelines persist in PostgreSQL.
  Their queries, updates, and archives are organization-scoped; membership and
  composite foreign keys prevent cross-organization owner/creator and related
  record references. Company and deal CRUD is soft-archived, and pipelines
  support basic management of names and stages. The Companies and Deals
  screens use the API and are responsive.
- Vendor management is available at `/vendors`. Vendor records are persisted
  per organization, and list, search, update, and archive operations are
  scoped to the verified workspace. Sales Representatives are limited to
  records they own; other members need the Vendors module grant. Billing &
  Invoicing is available at `/billing-invoicing` with workspace-specific
  billing settings, products, invoices, quotations, recorded payments, and
  receipts. Each financial query and mutation is scoped to the verified
  organization; billing settings are editable only by Owners and Admins.
  These records do not cross workspace boundaries. No payment gateway is
  connected by this invoicing module; payment records are manually recorded.
- Activities and task management are available at `/activities` and `/tasks`
  and use the authenticated CRM API for organization-scoped persistence,
  assignment, comments/history, filtering, sorting, and pagination. Lead demo
  and field-work scheduling creates linked tasks and calendar meetings. Tasks
  is an independently enabled workspace and team-member module, separate from
  Activities. The adopted MVP contract is documented in
  [`server/services/core-api/README.md`](server/services/core-api/README.md). The screen supports create, edit,
  completion/reopening, and archive. Managers can assign or unassign active team
  members; Sales Representatives are limited to self-assignment.
- Automation is available at `/automation`. Organization managers can create
  lead-triggered rules that create a linked follow-up task, pause/resume rules,
  archive them, and review successful run counts, last-run time, and recent
  successful runs. Rule execution is transactional with lead creation/status
  changes; assignment notifications are created in the same transaction. This
  owner-approved MVP has limited triggers/actions; see
  [`server/services/core-api/README.md`](server/services/core-api/README.md) for behavior and remaining policy
  assumptions.
- Email is available at `/email`. Users can compose plain-text messages for
  active contacts and view the organization-scoped outbox. Recipient addresses
  come from active contact records. Messages are saved as `not_configured` and
  are not delivered. Sales representatives are limited to their own contacts.
- Reports are available at `/reports` and show live, tenant-scoped summaries of
  lead status, deal outcomes and value, and activity status. Sales
  representatives see only their own leads and deals and assigned activities.
- Notifications are available in the top-bar inbox. The MVP persists a personal
  notification when another member assigns an activity or completes an activity
  created by the recipient, with unread counts and individual or bulk read
  actions. Email/push delivery and other event types are not included.
- Audit history is available at `/audit-logs` to Owners and Admins. It
  records successful API create/update/archive actions with actor, resource,
  and time, without copying request bodies. Read events are not recorded.
  Automation-generated tasks have a separate create event after the lead
  transaction commits. Audit writes are best-effort; failures are logged but do
  not roll back the completed CRM mutation.
- Settings are available at `/settings`. Owners and Admins can update the
  workspace name, currency display preference, time zone, and week start day;
  currency changes do not convert existing deal values. Settings has General,
  Leads, Roles, and Users sections; lead choices and workspace roles are
  documented as fixed until their customization APIs are implemented.
- New workspaces start pending and are directed to `/subscription` after sign-in.
  Owners/Admins buy a plan through PayU Hosted Checkout. The browser posts a
  server-priced, server-hashed checkout form. PayU returns to the API callback,
  which validates the reverse hash, matches the saved order and amount, then
  confirms status with PayU's `verify_payment` API before activating the plan.
  The plan duration is an administrator-configured whole number of days. The
  subscription page displays the verified result and selected plan; pending
  results can be rechecked from the API using the authenticated workspace
  context. A different plan can be
  purchased immediately by an active subscriber; the new plan starts after
  payment verification at its full configured price (no proration). Renewal is
  available during the final 10 days; it extends from the existing expiry.
  Partner-billed workspaces continue through their partner's checkout. Expired
  workspaces remain blocked while their data is retained.
  The full sequence and production limits are in
  [`docs/billing/payu-subscription-flow.md`](docs/billing/payu-subscription-flow.md).
- The approved interim role matrix now governs organization member management,
  settings, audit access, and CRM record permissions. The Activities & Tasks
  module uses the adopted role and soft-archive contract.
- CRM email drafts are saved to the organization outbox but are not sent.
  Password reset by email is unavailable until delivery is restored. Set
  `TRUST_PROXY_HOPS` only when the API is behind that exact trusted proxy
  chain.

## Change log

Update this section whenever implementation changes are made. Include what
changed, checks actually run, and any important remaining limitation.

- 2026-12-05: Staged architecture migration. Split the repository into
  `frontend/` and `server/` (gateway, core API, notification service); extracted
  the notification inbox behind a new API gateway; added `tenant-context` and
  `/health/ready` to the core API; updated scripts, CI, Docker assets and docs
  (see `ARCHITECTURE.md` and `docs/migration/MIGRATION_REPORT.md`). `API_PROXY_URL`
  must now point at the gateway and `TRUST_PROXY_HOPS` increases by one. No
  schema or data changes. Checks run: typechecks, 256 core API / 14 notification /
  6 gateway / 53 web tests, `npm run build:all`, migrations on an empty database,
  and an end-to-end run through Next.js -> gateway -> services. Docker images
  were not built (Docker unavailable).

- 2026-12-05: Made Tasks an independently enabled module alongside Activities.
  Added dynamic API authorization for the shared activity records and isolated
  field-work booking behind Tasks access; field executives can book for
  themselves, while managers can assign only to active members with Tasks
  access. Existing plans containing Activities now offer Tasks, without
  enabling it for workspaces or employees. Applied the additive migration.
  Checks: API/web typechecks, 271 API tests, 56 web tests, Prisma client
  generation, migration deployment, and `git diff --check`. Authenticated
  browser booking was not exercised.

- 2026-11-29: Configured the runtime PostgreSQL adapter to honor PostgreSQL
  `sslmode=require` semantics with private-CA poolers, avoiding node-postgres's
  default certificate verification mismatch. Prisma migration commands keep
  the original connection URL. API tests and typecheck passed.

- 2026-11-29: Kept Overview navigation on Next.js client-side links and added
  a workspace-scoped Auto refresh switch in the top bar. When enabled, the
  current page's workspace data refreshes every 45 seconds while the tab is
  visible and no dialog is open; the switch is on by default and can be paused.
  Refresh requests revalidate active module data without reloading the browser
  document. Frontend typecheck passed. Feature data refreshes when its page is
  active; background data for unmounted pages is not fetched.

- 2026-11-29: Cached enabled-module lists for 30 seconds per workspace and
  refreshes them in the background, so returning to a workspace can render its
  correct sidebar immediately. Lead, contact, and company dialogs now portal to
  the workspace shell so desktop overlays span across the fixed sidebar while
  retaining the selected CRM theme. Frontend typecheck passed; API authorization
  still enforces current module access independently of the sidebar cache.

- 2026-11-28: Expanded Lead, Contact, Company, Deal, and invoice dialogs to
  use the desktop workspace area, with viewport-sized scrolling and mobile
  sizing. Added an invoice preview action to the invoice list and details view,
  with customer, item, tax, total, and terms information aligned with the
  print/PDF output. Invoice view now supports recording a payment and creating
  its receipt without leaving the detail page. Lead loading now waits for a
  selected workspace, clears tenant data
  on workspace changes, times out stalled requests with a retryable error, and
  reuses the assignment-settings permission response instead of making a second
  `/auth/me` request. Workspace identity checks now fail to a retryable
  unavailable state after eight seconds. Checks: not run. The local source
  folder has no Git metadata, so branch association and remote push were not
  available from this checkout.

- 2026-11-17: Reworked the PayU subscription return flow so verified outcomes
  return to `/subscription` with a transaction reference, show a clear result,
  refresh the active plan after success, and support authenticated,
  workspace-scoped PayU status rechecks when a result is pending. Active
  workspaces can buy a different plan through the same verified checkout; the
  replacement starts immediately after confirmation at full plan price.
  Checks: API/web typechecks passed, 35 web tests passed, and all 15 focused
  PayU/billing API tests passed. The full API suite had 213 passes and 3
  failures in MembersController join-request test mocks. No live or sandbox
  transaction was run in this change.

- 2026-11-15: Integrated tenant-scoped Vendor Management and Billing &
  Invoicing from the Akshat codespace branch into the active project. Added
  vendor, invoice, quotation, product, payment, receipt, settings, and billing
  audit persistence; API/UI routes; navigation; module controls; and responsive
  styles. Preserved empty-by-default member module grants and workspace-level
  module enforcement. Verification: Prisma Client generation, 32 web tests,
  192 API tests, frontend/API typechecks, and frontend/API production builds
  passed. The two additive database migrations were not applied to a database.

- 2026-11-15: Added a 10-day subscription countdown, pre-expiry renewal
  requests, expiry-anchored extensions after platform-admin approval, and a
  glass lock overlay that leaves expired workspace data untouched. Payment
  remains manual because no gateway is integrated. Verification: 34 web tests,
  195 API tests, frontend/API typechecks, and frontend/API production builds
  passed. The local API health endpoint returned `200` and the active database
  has both additive vendor/invoicing migrations applied.

- 2026-11-14: Made workspace Owners/Admins full-access across CRM modules and
  restricted other members to explicit per-member grants, enforced in the API
  and navigation. New and newly approved employees start with no modules; old
  default grants are cleared while custom assignments are preserved. Applied
  the two additive membership-module migrations. Frontend and API typechecks
  passed; tests were not run.
- 2026-11-14: Split platform administration into separate Overview, Workspaces,
  Approvals, Onboard workspace, Subscription plans, and Audit log pages with
  responsive section navigation. Frontend typecheck passed; tests were not run.
- 2026-11-10: Added SMTP-delivered OTP verification before activating new
  workspace-owner accounts, removed platform-admin signup approval, and kept
  the per-workspace employee join-code and owner/admin membership review flow.
  OTPs are delivered to the email address provided at signup.
- 2026-11-05: Integrated the Aditya and Akshat branch work on `mergetest`.
  Preserved the existing cookie-session, organization-membership, and
  tenant-scoped member APIs where branch changes overlapped; retained the
  non-overlapping settings, reporting, billing, dashboard, control-panel, and
  subscription work, including the demo verification opt-out, later removed
  when signup no longer required verification. Added additive subscription/platform-audit schema
  migrations. Verification: Prisma Client generation, API typecheck/build, 124 API tests,
  web typecheck, 16 web tests, Next production build passed. Database migrations were not
  applied because no database URL/service is configured. Other CRM capabilities
  remain in the NestJS modular monolith.
- 2026-10-31: Replaced the home dashboard's sample metrics, deal rows, and
  activities with tenant-scoped API data; added loading, empty, retry, and
  authentication states. Removed fabricated trend percentages and corrected
  stale preview labels. Checks were not run in this turn; a visual browser pass
  and the project checks remain outstanding.
- 2026-10-31: Finished backend integration for the Activities, Automation, and
  Email work: tenant-scoped assignment updates and notifications, automation
  run history and role enforcement, and SMTP-backed contact email delivery with
  persisted delivery states. Verification: API tests (78), web tests (16), API
  and web typechecks, API build, Prisma Client generation, and local migration
  deploy passed; all 11 migrations were already applied. SMTP delivery itself
  was not exercised against a configured mail provider.
- 2026-10-31: Added a creator notification when another member completes an
  activity and best-effort audit entries for automation-generated activities
  after the lead transaction commits. Added and applied the notification enum
  migration. Verification: 79 API tests, 16 web tests, API/web typechecks, API
  build, Prisma Client generation, and migration deploy passed. Live SMTP
  delivery remains unverified because SMTP is not configured.
- 2026-10-30: Improved mobile navigation so the menu overlays the page and closes
  from the backdrop or Escape, and fixed the Activities layout to stack its
  sidebar and content on phone-sized screens. Verification: all 16 web tests
  and frontend typecheck passed, as did the Next.js compile-mode build.
  Standard `next build` compiled but its worker was terminated during the
  TypeScript step; standalone typecheck passed.
- 2026-10-30: Refined the dashboard for narrow phones: increased mobile text and
  tap targets, compacted the top bar, and switched summary cards to a readable
  single-column layout below 420px. Frontend typecheck passed, and the live
  dashboard and generated mobile CSS returned HTTP 200 with the expected phone
  breakpoints. The focused Vitest worker exited before running tests; the
  compile-mode build was terminated by SIGTERM.

- 2026-10-30: Added live Reports, personal assignment Notifications, manager-only
  Audit Logs, and organization Settings APIs and UI. Added tenant-scoped
  persistence for notifications, audit events, and workspace preferences.
  Verification: 61 API tests, 15 web tests, API/web typechecks and builds,
  Prisma validation/client generation, local migration deployment, and
  authenticated `200` smoke checks for all four APIs through the web proxy.
  At that point notifications covered activity assignments only, audit entries
  omitted service-side automation effects, and role policy remained provisional.

- 2026-10-29: Added the Email outbox MVP: tenant-scoped messages to active
  contacts, role/ownership checks, outbox pagination/search, and responsive
  compose/history UI. No provider is configured, so the API/UI state that no
  email is sent. Verification: 50 API tests, 8 UI tests, API/web typechecks and
  builds, Prisma validation and client generation. Migration application was
  not run because no local `DATABASE_URL` is configured.

- 2026-10-29: Added the Automation MVP: organization-scoped rules trigger on
  lead creation or a selected lead status and create linked follow-up tasks;
  managers can manage rules and inspect successful run counts and last-run
  times. Verified with 44 API tests, 6 UI tests, API/web typechecks, API/web
  builds, and a local API smoke test. Role access remains provisional pending
  shared-contract review.
- 2026-10-31: Completed the Automation MVP integration: role-gated rule
  management, visible per-rule run history, and transactional notifications
  when automation assigns a follow-up task to another member. Adopted the
  interim role matrix for automation permissions and updated the contract docs.
- 2026-10-31: Connected the Email outbox to the shared SMTP transport. Messages
  send synchronously when SMTP is configured and record sent/failed status;
  otherwise they remain saved as not configured. Updated the composer and
  outbox to show delivery state. Automatic retries remain out of scope.

- **2026-10-28:** Added Prisma/PostgreSQL identity tables and migration, persisted
  signup/login/logout sessions, membership-checked tenant context, organization
  list/create endpoints, local PostgreSQL Compose setup, and first API unit
  tests. Root and API typechecks and the API build passed; Prisma schema
  validation passed; all 3 API unit tests passed after rerunning outside the
  sandbox. Database migration application could not be exercised because the
  container has no Docker daemon. CRM record persistence is still in memory.
- **2026-10-28:** Migrated leads and contacts to Prisma/PostgreSQL, added tenant
  composite foreign keys, archive/search/filter/sort/pagination behavior,
  contact-email uniqueness per organization, deterministic local seed records,
  and API unit coverage for tenant scope and server-controlled ownership.
- **2026-10-28:** Added tenant-scoped company persistence and CRUD endpoints,
  soft archival, search/sort/pagination, server-controlled ownership, seeded
  local company records, and API unit coverage. Prisma schema validation,
  Prisma client generation, API typecheck/build, and all 6 company tests passed.
- **2026-10-28:** Fixed contact creation with omitted optional fields. Added
  tenant-scoped deals and pipelines with stage membership validation, a default
  pipeline for new/existing organizations, responsive API-backed Companies and
  Deals screens, local sample deals, a public health route, and API tests.
  Prisma schema validation/generation, API and web typechecks/builds, all 24 API
  tests, local migration deployment, and seeded API login/list requests passed.
  The web preview is running at `http://localhost:3000`; local API runs on
  port 4001 for this preview. Activities remain without an API.

- **2026-10-28:** Fixed browser-to-API connectivity for hosted/forwarded previews
  by proxying same-origin `/api/v1` requests through Next.js. Sign-in, sign-up,
  and CRM requests now use the same API client; configure the server-side
  `API_PROXY_URL` instead of exposing a browser-local API URL.
- **2026-10-29:** Integrated the shared CRM foundation from `main` and moved the
  Activities sample UI to `/activities` so it no longer replaces the shared
  dashboard. The Activities screen remains demo-only pending shared API,
  authentication, tenancy, and contract coordination.
- **2026-10-29:** Added a persisted, tenant-scoped Activities API and connected
  the `/activities` screen through `crmApiFetch`, including linked-record
  validation, API-backed filters and pagination, completion/archive actions,
  and manager-only team assignee selection. Archive semantics remained pending
  shared-contract review at that time.
- **2026-10-31:** Completed the Activities & Tasks MVP: added edit support,
  activity type and priority filters, assignment-change notifications, and
  consistent UI permissions. Adopted soft archive and the interim role matrix
  as the module contract; updated architecture and API documentation.



## Central commerce provisioning

The CRM exposes private provisioning APIs for a trusted central commerce backend:

- `POST /internal/v1/tenants/provision`
- `GET /internal/v1/provisioning/{requestId}`
- `POST /internal/v1/provisioning/{requestId}/activation-email/retry`

Both require `Authorization: Bearer <CRM_PROVISIONING_TOKEN>`. Provision requests
also require an `Idempotency-Key`. The CRM validates the active plan and its
server-side price, then creates the organization, pending Owner membership,
plan entitlements, default sales pipeline, and hashed one-time activation token
in a database transaction. The owner sets a password at `/activate-account`;
the token expires after one hour and can be used only once. Existing self-
service signup and platform-admin flows remain available.

The central backend must call provisioning only after its payment provider has
verified payment. The CRM endpoint does not accept browser requests as payment
proof and does not initiate central checkout. Configure a unique random
`CRM_PROVISIONING_TOKEN` in the API environment and the central backend's
secret manager. This workspace does not contain the central commerce code, so
its order/payment ledger, verified webhook worker/outbox, and central admin
console remain an integration task. CRM activation email delivery is tracked
in provisioning status and can be retried by the trusted central backend.

## Next session

- Start both local processes with `npm run dev` (web on port `3000`, API on
  port `4000`). The local `.env` database setting currently points to
  `localhost`; use the Supabase connection string in Render's environment for
  deployment.
- The same-origin API proxy was verified for login and the Reports,
  Notifications, Audit Logs, and Settings endpoints. Sign in with the
  local-only credentials in `DEMO-CREDENTIALS.local.md`.
- Deploy the web and API together in one Render web service using
  [`docs/deployment/render.md`](docs/deployment/render.md). Apply Prisma
  migrations before deployment. Do not put production secrets in Git.
