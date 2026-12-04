# CRM Microservices Overview

## Business domains found in the code

Discovered from `server/services/core-api/src` (module sizes are approximate
lines of TypeScript) and the 47-model Prisma schema. Only domains that exist
are listed; no artificial services were invented.

| Domain | Module(s) | Size | Status |
| --- | --- | --- | --- |
| Identity & authentication | `auth` | ~1,100 | Core API |
| Organizations, teams, roles | `organizations` (members, join requests, custom roles) | ~860 | Core API |
| Leads (assignment, statuses, calls, conversion, CSV import) | `leads` | ~1,100 | Core API |
| Contacts | `contacts` | ~290 | Core API |
| Companies | `companies` | ~360 | Core API |
| Vendors | `vendors` | ~240 | Core API |
| Sales pipelines & deals | `pipelines`, `deals` | ~320 | Core API |
| Activities (tasks, calls, reminders) | `activities` | ~520 | Core API |
| Automations | `automations` | ~280 | Core API |
| Email outbox (saved, never sent) | `emails` | ~150 | Core API |
| Reports & dashboard | `reports`, `dashboard` | ~190 | Core API |
| Billing, subscriptions, PayU | `billing` | ~810 | Core API |
| Invoicing & quotations | `invoicing` | ~1,620 | Core API |
| Platform control panel | `control-panel` | ~1,170 | Core API |
| Partner integration & provisioning | `partners`, `provisioning` | ~550 | Core API |
| Tenant audit logs | `audit-logs`, `audit` | ~190 | Core API |
| Settings | `settings` | ~140 | Core API |
| Demo data | `demo-data` | ~770 | Core API |
| **Notifications (inbox)** | `notification-service` | ~450 | **Extracted** |
| Edge routing | `gateway` | ~160 | **New** |

## Why only the notification inbox was extracted

Selection criteria: the capability must have a self-contained read/acknowledge
surface, no cross-entity business rules, and no need to join in the same
transaction as other writes.

- `notifications` rows are **created** inside transactions in `activities`,
  `automations` and `organizations/members` (with foreign keys to activity and
  membership), so creation stays in the core API.
- The **inbox** (list, mark one read, mark all read) touches only the caller's
  rows and has no business rules, so it can live behind its own process and be
  scaled or deployed independently.

Not extracted, and why:

- **Leads / contacts / companies / deals / activities** - lead conversion,
  activity linking and company management write several of these tables in one
  transaction under composite tenant foreign keys.
- **Auth / organizations / control panel** - they define the tenant boundary
  every other module depends on.
- **Billing / invoicing** - tied to subscription state read by the module gate
  on every request.
- **Reports** - a candidate once a read model or replica exists; today it reads
  twelve tables owned by other modules (see the dependency map).

## Business workflows

Lead -> customer conversion, sales pipeline, activity, communication and
reporting workflows run unchanged inside the core API, in the same transactions
as before. Only the notification bell's three calls moved to the new service.
Verification of that path is in the [migration report](../migration/MIGRATION_REPORT.md).
