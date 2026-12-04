# Database Ownership

One PostgreSQL database; **no schema, data or migration history was changed**
by this migration. The core API remains the only owner of
`server/services/core-api/prisma/schema.prisma` and `prisma/migrations/` (about
70 migrations, applied cleanly to an empty database during verification with
`prisma migrate deploy`).

A database-per-service split was rejected for now: composite tenant foreign keys
(`(organization_id, id)`) and multi-table transactions span every CRM domain.
This is the transitional model: **logical ownership with controlled access**.

## Logical ownership (47 models)

| Domain | Models | Owner |
| --- | --- | --- |
| Identity & tenancy | User, Organization, Membership, WorkspaceRole, Session, EmailToken, OrganizationInvitation, GlobalSecuritySettings, RateLimitBucket, OrganizationSettings | core-api |
| Customers & sales | Lead, LeadConversion, LeadCall, Contact, Company, Vendor, Pipeline, PipelineStage, Deal | core-api |
| Activities & automation | Activity, AutomationRule, AutomationRun, EmailMessage | core-api |
| Billing & subscriptions | SubscriptionPlan, OrganizationSubscriptionPlanOverride, SubscriptionActivationRequest, SubscriptionPayment, AdditionalSeatPurchase, Billing* (settings, products, invoices, items, quotations, items, payments, receipts, audit events) | core-api |
| Partners & provisioning | IntegrationPartner, PartnerApiKey, PartnerCustomerMapping, PartnerWebhookEvent, PartnerApiUsageLog, ProvisioningRequest | core-api |
| Audit & demo | AuditLog, PlatformAuditLog, OrganizationDemoData | core-api |
| **Notifications** | **Notification** | **Shared by design (below)** |

### `notifications`

| Operation | Owner | Why |
| --- | --- | --- |
| INSERT | core-api | Written inside the originating transaction (activity assignment/completion, join requests, automations) with FKs to `activities` and `memberships`. |
| SELECT, `UPDATE read_at` | notification-service | Inbox for the authenticated member. Every statement filters by `organization_id` **and** `recipient_user_id` supplied by the core API's verified context. |
| DELETE | core-api | Demo-data cleanup and cascades from organization/membership removal. |

The service uses plain SQL through `pg` (no second ORM, no second schema file),
so there is no conflicting Prisma configuration. The existing index
`(organization_id, recipient_user_id, read_at, created_at)` serves every query.

## Recommended hardening (not applied)

- Give the notification service its own database role limited to
  `SELECT` and `UPDATE (read_at)` on `notifications`.
- PostgreSQL row-level security for tenant tables (also an open item in
  `docs/CRM_CODEBASE_AUDIT_2026-11-21.md`).
- Adopt a transactional outbox before extracting any service that must react to
  core writes.

## Rules for future changes

1. Schema changes go through `npm run db:migrate` in the core API and are
   committed as new migration folders. Never reset shared databases.
2. A service may not query tables owned by another service except as listed
   here. New access requires an entry in this document.
3. Every tenant-owned query is scoped by `organization_id` from a verified
   context, never from request input alone.
