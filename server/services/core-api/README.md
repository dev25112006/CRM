# CRM API (core)

The core API is a NestJS workspace (`@myr-crm/core-api`). Its routes use the
`/api/v1` prefix. It owns identity, tenancy, all CRM records, billing, the
platform control panel and the Prisma schema. Browser traffic reaches it through
the gateway (`server/gateway`); the **notification inbox routes**
(`/api/v1/notifications*`) are served by
[`notification-service`](../notification-service/README.md) and are not
available on this process. Other services authorize callers through
`GET|POST /api/v1/tenant-context`.

From the repository root, create the local database and copy `.env.example` to
`.env`:

```sh
docker compose up -d postgres
cp .env.example .env
npm run db:generate
npm run db:deploy
npm run db:seed
```

For a new local migration, use `npm run db:migrate` after editing
`server/services/core-api/prisma/schema.prisma`. Commit the generated migration folder. Do not
run reset commands against a shared or production database.

Then start the applications:

```sh
npm run api:dev
npm run api:typecheck
npm run api:build
```

The API listens on port `4000` by default. Set `PORT` to use a different port.
`GET /api/v1/health` is an unauthenticated liveness check. Protected CRM routes
require a persisted session and an active organization membership.

## Authentication and account recovery

The web app provides `/sign-in`, `/sign-up`, `/forgot-password`,
`/reset-password`, and `/verify-email` for old verification links. A new
workspace Owner enters a one-time code before their account and Owner membership
become active; platform-admin signup approval is not required. The code is
SHA-256 hashed in the existing email-token table and expires after 10 minutes.
SMTP is required for workspace-owner signup and uses `SMTP_HOST`, `SMTP_PORT`,
`SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM`. Signup codes are sent to the
address supplied during signup. Password reset and CRM contact email delivery
remain disabled. Teammates can still create an account, sign in, and request
access with their workspace's unique join code; an Owner/Admin reviews those
requests in Team & access. The API
exposes `POST /api/v1/auth/signup`, `POST /api/v1/auth/login`,
`POST /api/v1/auth/signup/verify`, `POST /api/v1/auth/signup/resend-otp`,
`POST /api/v1/auth/logout`, `GET /api/v1/auth/me`,
`POST /api/v1/auth/password-reset/request`,
`POST /api/v1/auth/password-reset/confirm`,
`POST /api/v1/auth/email-verification/resend`, and
`POST /api/v1/auth/email-verification/confirm`. The verification endpoints
remain for compatibility with links already sent; signup-owner OTP verification
is a separate account-activation step. The old `REQUIRE_EMAIL_VERIFICATION`
setting is ignored. The platform control panel's remaining workspace-approval
actions apply only to legacy signup records that have no outstanding OTP token;
they cannot approve a new signup before code verification.

Login sets a seven-day `myr_session` HttpOnly, SameSite=Lax cookie, with Secure
enabled in production. The API stores only the SHA-256 session digest and accepts
that cookie for protected requests; the raw session token is never returned in
JSON or stored in browser storage. Unsafe requests with an Origin header must
match `WEB_ORIGIN`, and production cookie-authenticated mutations require the
expected Origin. When a plan's active-device limit is reached, a valid login
response includes safe device labels and session IDs; retrying with
`revokeDeviceSessionId` signs out that device and creates the new session
atomically. Password reset by email remains disabled and the request
endpoint returns an unavailable response. Existing reset
tokens, if any, remain one-use values stored only as SHA-256 digests; successful
resets revoke every existing session for that user.

The local, non-production seed creates `admin@myrcrm.local` with password
`MyrAdmin123!`; this account can access `/control-panel` when no
`PLATFORM_ADMIN_EMAIL` is configured. Production never creates this demo
account. Configure `PLATFORM_ADMIN_EMAIL` with exactly one existing active
account to grant access to the platform control panel. The legacy
`PLATFORM_ADMIN_EMAILS` setting is accepted only when it contains one distinct
email; multiple addresses fail closed.

Platform administration is separate from customer workspace administration.
The configured platform account can manage platform-wide plans and workspaces.
Customer Owners and Admins are organization memberships, not platform admins:
their API requests are scoped to a workspace where they have an active
membership, and changing the organization ID does not grant access to another
customer's records or team. Team roles then limit record management inside
that workspace.

## Workspace trial and activation

Signup creates the Owner's organization with a pending subscription. After
sign-in, the web app routes the Owner to `/subscription`, where they can pay
INR 49 through PayU to start a two-day trial. Plan purchases and renewals use
the configured INR plan price. The API creates the signed checkout fields and
payment order; it validates PayU's callback hash and verifies the transaction
with PayU before activating or extending access. No platform-admin approval is
required for a verified payment. The platform control panel shows the latest
payment state and PayU reference.

Configure `PAYU_MODE=test`, `PAYU_MERCHANT_KEY`, `PAYU_MERCHANT_SALT`, and
`PAYU_CALLBACK_URL` in the API environment. For sandbox checkout, PayU must be
able to reach the callback URL through the customer's browser. Keep the merchant
salt server-only. The workspace shows a 10-to-1 day expiry countdown; renewals
are available during the final 10 days and extend from the current expiry date.
After expiry, CRM access is locked until payment, while workspace data remains
stored.

Apply database changes with `npm run db:deploy` before starting the API version
that includes PayU subscription payments.

Workspace Owners and Admins have access to every CRM module. Other team members
start with no modules and receive only modules selected for them in Team &
access, limited to modules available to the workspace; the Team module remains
administrator-only. The API enforces these assignments as well as reflecting
them in workspace navigation. Platform admins can control workspace module
availability from each workspace's module-access controls in `/control-panel`. The
platform control panel also lists each workspace Owner and active team members,
summarizes won deal value and open pipeline value, and provides a paginated
deal list with company, stage, owner, and value details. These cross-workspace
read endpoints are protected by the single platform-admin identity; customer
workspace admins remain limited to their own organization.

Authentication and join-request endpoints use PostgreSQL-backed rate-limit
windows keyed by hashed IP and, where applicable, normalized email or user ID.
Limits include 5 login and signup attempts per minute, 3 signup-code resends per
hour, 10 signup-code verifications per hour, and 5 workspace join requests per
hour per user.
Expired buckets are periodically removed by the API.

SMTP is used only for workspace-owner signup verification codes. Password reset
by email remains unavailable, and CRM contact messages can still be saved to
the outbox but are not sent.

`GET /api/v1/organizations` lists the caller's active memberships and
`POST /api/v1/organizations` creates another workspace with the caller as
Owner. Organization IDs in `x-organization-id` select a tenant only after the
API verifies the caller's active membership. The Next.js app proxies browser
requests through its own `/api/v1` origin. Set `API_PROXY_URL` on the web
server if the API is not at `http://localhost:4000/api/v1`; set `WEB_ORIGIN` to
the web app origin when it differs from `http://localhost:3000`.

The API rate limiter uses Express `request.ip`. Set `TRUST_PROXY_HOPS` to the
exact trusted reverse-proxy hop count when deployed behind a proxy, and ensure
the API cannot be reached directly by untrusted clients that can spoof
`X-Forwarded-For`.

The seed account is `maya@studionorth.co` with password `password123`; it and
the sample leads/contacts are for local development only. Leads and contacts
are persisted in PostgreSQL and scoped by the verified organization. Their
list endpoints accept `page` (default 1), `pageSize` (default 25, maximum 100),
and supported `sortBy`/`sortOrder` values, and return pagination metadata.
Contact emails are unique within an organization, including archived contacts.
Companies are persisted in PostgreSQL and use tenant-scoped CRUD routes at
`/api/v1/companies`. The list route supports `q`, `page`, `pageSize`,
`sortBy` (`createdAt`, `name`, or `industry`), and `sortOrder`; records can be
updated with `PATCH /api/v1/companies/:id` and archived with
`DELETE /api/v1/companies/:id`. The company fields are `name` (required),
`industry`, `website`, and `phone`; ownership and organization are derived from
the authenticated request. As with leads and contacts, company records are
restricted to the verified organization and representative-owned records.

## Vendors

Vendor records use `/api/v1/vendors` for tenant-scoped list, create, get,
update, and archive operations. `GET /api/v1/vendors/summary` and
`GET /api/v1/vendors/categories` return counts and categories for the selected
workspace. The list supports search, status/category/date filters, pagination,
sorting, and representative ownership restrictions. Organization and creator
are derived from verified request context; record IDs alone do not grant
access. Owners/Admins manage workspace module availability, and other members
need the Vendors module explicitly assigned.

## Billing and invoicing

The Billing & Invoicing screen is available at `/billing-invoicing`; its API is
under `/api/v1/invoicing`. It supports workspace billing settings and summary
data, products, invoices and invoice items, quotations, payment entries, and
receipts. Invoice totals use decimal-safe calculations. Billing settings,
products, invoices, quotations, payments, receipts, and billing audit events
are stored with an organization ID. The controller derives that ID from the
verified organization context and includes it in record lookups and writes;
customer/contact/company/product relationships are checked within the same
workspace. Owners/Admins alone can change billing settings; other actions use
the existing role and record-ownership checks. Workspace module availability
and per-member grants separately gate access to Vendors and Billing &
Invoicing. This module records payments manually; it does not connect PayU or
another payment gateway.

## Deals and pipelines

Every organization receives a default Sales pipeline with Discovery, Qualified,
Proposal, and Negotiation stages. `GET /api/v1/pipelines` lists the pipelines
and their stages. Managers (Owner, Admin, or Sales Manager) can create a
pipeline with `POST /api/v1/pipelines`, rename one with
`PATCH /api/v1/pipelines/:id`, or append a stage with
`POST /api/v1/pipelines/:id/stages`.

Deals use `/api/v1/deals` for tenant-scoped list, create, get, update, and
archive operations. Lists support `q`, `pipelineId`, `status`, pagination, and
sorting. Deal fields include `name`, `value`, `closeDate`, `status`,
`companyId`, `pipelineId`, and `stageId`; the API verifies company, pipeline,
and stage membership in the active organization. Deletion archives a deal.

## Team join requests and roles

`GET /api/v1/organizations/members` lists active members for Owners and Admins. `PATCH
/api/v1/organizations/members/:userId` changes a member to Admin, Sales Manager,
Sales Representative, or Read-only User; only Owners and Admins may manage
members. Owners cannot be changed through this endpoint. Only the current Owner
can transfer ownership with `PATCH
/api/v1/organizations/members/:userId/transfer-ownership`; the previous Owner
becomes an Admin. Members can be removed with `DELETE
/api/v1/organizations/members/:userId`. Owner uniqueness and transfer are
protected by a transaction and a database partial unique index.

Owners and Admins can get the workspace join code from
`GET /api/v1/organizations/join-code`. A signed-in user submits that code to
`POST /api/v1/organizations/join-requests`; requests are saved as pending
memberships and notify workspace Owners/Admins in-app. Owners/Admins review
requests with `GET /api/v1/organizations/membership-requests` and
`PATCH /api/v1/organizations/membership-requests/:userId` using an `approve` or
`decline` decision. `GET /api/v1/organizations/join-requests` lets a user check
their pending or active workspace requests. A names-only active member
directory at `GET /api/v1/organizations/assignees` is available to Owners,
Admins, and Sales Managers for activity assignments.
Newly approved and CSV-imported employees start with no module grants. Owners
and Admins assign available modules with
`PATCH /api/v1/organizations/members/:userId/modules`; these grants are enforced
by the API as well as the employee's navigation.

The interim role matrix is approved for the MVP and documented in
[`../../docs/architecture/role-permission-proposal.md`](../../docs/architecture/role-permission-proposal.md).
Owners/Admins alone manage members, workspace settings, and audit history.
Sales Managers retain pipeline, activity assignment, automation, and
organization-wide sales-record management. Sales Representatives read/update
their own records and cannot archive or reassign. Read-only Users cannot mutate
CRM records.

## Activities and Tasks

Activities at `/activities` use `GET /api/v1/activities`,
`POST /api/v1/activities`, `GET /api/v1/activities/:id`,
`PATCH /api/v1/activities/:id`, and `DELETE /api/v1/activities/:id`.
The separate Tasks module at `/tasks` uses `/api/v1/tasks`. Both APIs use the
shared HttpOnly session cookie and `x-organization-id`; the API verifies active
membership and scopes records to that organization.
The Tasks API has list, summary, stage, project, template, checklist, dependency,
comment, and history routes. Tasks have their own Kanban stages and support
subtasks and recurring schedules.

Activity fields include `category`, meeting `durationMinutes`, `meetingType`,
`location`, and `linkedTaskId` in addition to `id`, `organizationId`, `type`,
`title`, `description`, `status`, `priority`, `dueAt`, `completedAt`, `assignedToUserId`,
`relatedToType`, `relatedToId`, `createdByUserId`, `createdAt`, and
`updatedAt`. Responses also include `assignedToName`, `relatedToName`, and
`createdByName`. Activity types are `call`, `meeting`, `note`, and `email`;
statuses are `open`, `in_progress`, `completed`, and `cancelled`; priorities
are `low`, `normal`, and `high`. The server controls organization, creator, and
timestamps. A completed status sets `completedAt`; reopening clears it.

The list accepts `q`, `type`, `status`, `priority`, `assignedToUserId`,
`relatedToType`, `relatedToId`, `page`, `pageSize`, `sortBy`, and `sortOrder`.
It also accepts `category`, `dueFrom`, and `dueTo`.
Pagination defaults to page 1 and pageSize 25 (maximum 100). Sort fields are
`createdAt` and `dueAt`; sort order is `asc` or `desc`. Lists return
`{ data: [...], meta: { page, pageSize, total, totalPages } }`; single-record
routes return `{ data: ... }`; errors use
`{ error: { code, message, details } }`. Related-record type and ID must be
provided together, and active lead, contact, company, and deal references are
validated against the selected organization. Assignees must be active members
of that organization. Owners, Admins, and Sales Managers can choose an active member in
the UI; Sales Representatives are limited to self-assignment.

The MVP contract uses soft archive for `DELETE`, consistent with other CRM
records. The Owner-approved role matrix applies: Owner, Admin, and Sales
Manager can read, create, update, assign, and archive organization activities;
Sales Representatives can read and update assigned activities and create
activities assigned to themselves, but cannot reassign or archive; Read-only
Users can read. Assignment changes notify the new assignee. The `/activities`
screen supports create, edit, completion/reopening, archive, filtering, search,
sorting, and pagination.

Tasks are independent records with their own Kanban stages; the board supports
projects, templates, subtasks, checklists, dependencies, recurring schedules,
comments, and history. Task permissions (`tasks.view`, `tasks.create`,
`tasks.update`, `tasks.assign`, and `tasks.archive`) and field-work permissions
are enforced per workspace role. Workspace roles can be created with
permission subsets under their selected profile ceiling. Lead demo and
field-work scheduling uses `POST /api/v1/leads/:id/field-work` to atomically
create a Task assigned to the field executive and a separate meeting Activity
linked to that Task. Scheduled meetings appear in the lead timeline; work
appears in Tasks. Lead assignment changes are available at
`GET /api/v1/leads/:id/assignment-history`.

Tasks and Activities are independent module entitlements. Field executives
need `tasks.create` and `field_work.schedule` to book for themselves; managers
also need `tasks.assign` to book for another active team member. Existing
subscription plans that include Activities receive Tasks as an available module
through the additive module migration; Tasks is not automatically enabled for
a workspace or its members. Apply the independent Task-domain migration with
`npm run db:deploy` before starting the API version that uses the new Task
tables.

## Automation — owner-approved MVP

Rules use `GET/POST /api/v1/automations`, `PATCH /api/v1/automations/:id` to
pause/resume, `DELETE /api/v1/automations/:id` to soft-archive, and
`GET /api/v1/automations/:id/runs` for the latest successful executions. Every
query and mutation is scoped to the verified organization. All active members
can read rules and runs; only Organization Owners, Admins, and Sales Managers
can create, pause, resume, or archive rules.

All active organization members can read rules and successful run history.
Only Owners, Admins, and Sales Managers can create, pause, resume, or archive
rules, following the approved interim role matrix.

A rule supports one trigger (`lead_created` or `lead_status_changed`) and one
action: create a linked Task. A status-change trigger requires a lead status.
The task title can contain `{{leadName}}`; the task uses the configured
priority and due offset (0–365 days), is assigned to the lead owner, and is
linked to that lead. Each rule runs at most once per lead. Lead writes,
generated tasks, and successful run records share one database transaction, so
an automation failure rolls back the triggering lead write as well.
Run history is available per rule and the UI displays the latest 50 successful
runs. If a generated task is assigned to another member, that member receives
a task assignment notification in the same transaction.

This MVP uses synchronous lead-created and lead-status-changed triggers and
creates linked tasks. Run history stores successful executions only. Delete
uses soft archive. Scheduled, email, deal, retry, and failure-history
workflows are outside this MVP contract.

## Email outbox

The Email screen at `/email` uses `GET /api/v1/emails` to list messages and
`POST /api/v1/emails` to save a plain-text message. Requests use the shared
HttpOnly session cookie and verified organization context. The create body contains
`contactId`, `subject`, and `body`; the recipient name and address are copied
from an active contact on the server, so clients cannot substitute an address.
Subjects are single-line and limited to 255 characters; message bodies are
limited to 20,000 characters.

The list accepts `q`, `page`, and `pageSize` (default 1 / 25, maximum 100) and
returns `{ data: [...], meta: { page, pageSize, total, totalPages } }`.
Organization Owners, Admins, and Sales Managers can view the organization's
outbox. Sales Representatives can view and compose messages only for their own
contacts; Read-only Users can view but cannot compose.

CRM contact messages are saved with status `not_configured` and are not sent;
SMTP configuration is used only for workspace-owner signup codes. Signup uses
OTP verification without platform-admin approval, while teammates use their
workspace join code and Owner/Admin membership review.
Message bodies are plain text and the recipient address always comes from the
selected active contact. The UI shows each message's delivery state.

Templates, attachments, and inbound mailbox sync are outside this MVP.

## Reports — live summary

`GET /api/v1/reports/summary` returns organization-scoped totals for active
leads, deals grouped by outcome and value, and activities grouped by status,
including open pipeline value and won revenue. Sales Representatives are
restricted to leads/deals they own and activities assigned to them; other
members see the organization summary. The `/reports` screen refreshes from this
endpoint. Report exports, saved report definitions, and scheduled delivery are
not included.

## Notifications — activity assignments and completion

`GET /api/v1/notifications?limit=20` returns the signed-in member's recent
notifications and unread count. `PATCH /api/v1/notifications/:id/read` marks
one notification read; `POST /api/v1/notifications/read-all` marks that
member's unread notifications read. Every query is scoped to the verified
organization and recipient. Creating or reassigning an activity to another
member creates an `activity_assigned` notification in the same transaction.
Completing an activity created by another member creates an
`activity_completed` notification for its creator in the same transaction.
The top-bar inbox shows both event types; email/push delivery and configurable
notification preferences are not included.

## Audit logs — mutation history

`GET /api/v1/audit-logs` returns paginated events for the verified organization
and is limited to Owners and Admins. A global API interceptor
records successful create, update, and archive requests as action, resource
type/ID, actor, and timestamp. Request bodies and read events are not stored;
authentication, health, and notification routes are excluded. Automation-
generated activities receive a separate create event after the lead transaction
commits. Audit persistence is best-effort: a failed audit insert is logged by
the API but does not roll back the completed CRM mutation. The `/audit-logs`
screen displays the history.

## Organization settings

`GET /api/v1/settings` returns the selected organization's name and preferences,
with defaults when none have been customized. `PATCH /api/v1/settings` allows
Owners and Admins to update `organizationName`, `currency`
(`USD`, `CAD`, `EUR`, or `GBP`), `timezone`, and `weekStartsOn` (0–6). All
settings are organization-scoped and unknown fields are rejected. The currency
is a display preference and does not convert stored deal values. The `/settings`
screen disables editing for other roles.

## Leads preview

Leads are scoped to the authenticated user's active organization. Requests use
the HttpOnly session cookie established by sign-in; `x-organization-id` may select an
organization only when the user is a member of it. The list endpoint accepts
`q`, `source`, `status`, `page`, `pageSize`, `sortBy`, and `sortOrder`. Create,
update, and archive use
`POST /api/v1/leads`, `PATCH /api/v1/leads/:id`, and
`DELETE /api/v1/leads/:id`. Deletion archives a lead, and archived leads are
excluded from the active list. Organization owners and admins can preview even distribution with
`POST /api/v1/leads/distribute/preview`, then apply the reviewed assignments
with `PATCH /api/v1/leads/distribute`. Preview accepts `scope` (`selected` or
`all`), `assigneeUserIds`, and (for selected leads) `leadIds`; assignment
targets must be active members of the selected organization. The legacy
`POST /api/v1/leads/distribute` endpoint remains available for compatibility.
`GET /api/v1/leads/assignment-settings` returns the assignment controls and
eligible team members. Owners and admins can use `PATCH` on that route to turn
on round-robin assignment for new leads and choose the eligible team members.
`POST /api/v1/leads/import/validate` checks CSV rows and likely duplicates;
`POST /api/v1/leads/import` creates reviewed rows without overwriting existing
leads. CSV fields are `name`, `company`, `source`, and `status`; supported
sources and statuses match the existing lead form. Missing source/status values
default to `website`/`new`. `GET /api/v1/leads/export` accepts the supported
list filters and exports only leads the caller may access in the active
organization. CSV upload is limited to 5 MB in the web app, and imports should
be split into batches small enough for the API request limit.
Contacts use matching CRUD routes under
`/api/v1/contacts`, with `q`, pagination, and sorting on the list route.

## Team onboarding CSV

Only active workspace Owners and Admins can use the team CSV endpoints:
`POST /api/v1/organizations/members/import/validate`,
`POST /api/v1/organizations/members/import`, and
`GET /api/v1/organizations/members/export`. Employee CSV columns are `email`,
`name`, and `password`; imports create active Sales Representative memberships
only in the selected workspace. The API validates email/name/password,
duplicate accounts, duplicate rows, and current plan/trial seat limits before
creating the batch transactionally. Passwords are hashed using the existing
scrypt format and are not returned in preview, result, or audit data. The
current sign-in flow does not support a forced password reset, so admins should
provide temporary passwords to employees through a secure channel and ask them
to change them after sign-in. The web app limits CSV files to 5 MB and batches
the JSON request payload to 80 KB to fit the API's existing body-size limit;
large imports must be split into smaller files. Employee CSV exports contain
work email, name, role, and join date, and are recorded in the workspace audit
log. The existing individual onboarding and join-request approval flows remain
available.

## Platform audit export

The Platform Admin control panel provides a CSV export of audit events using
`GET /api/v1/control-panel/audit-logs/export`. Access is restricted by the
existing Platform Admin guard; workspace Owners/Admins cannot read platform-
wide audit data. The action filter is applied by the API, and the control panel
also applies its current search filter to the downloaded rows. Exported fields
include timestamp, actor, action, workspace/record, and redacted details;
authentication secrets and password-like metadata are omitted.
