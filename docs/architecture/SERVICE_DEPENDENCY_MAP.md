# Service Dependency Map

## Runtime dependencies

```text
frontend ──HTTP──> gateway ──HTTP──> core-api ──SQL──> PostgreSQL
                      │                 ▲
                      └──HTTP──> notification-service ──SQL──> PostgreSQL
                                        └──HTTP (tenant-context)──┘
```

| Caller | Callee | Purpose | Failure behavior |
| --- | --- | --- | --- |
| frontend | gateway | all `/api/v1/*` | Next.js returns the gateway error |
| gateway | core-api | default route, `/internal/v1/*` | 502 `bad_gateway` / 504 `gateway_timeout` |
| gateway | notification-service | `/api/v1/notifications*` | 502 / 504; the rest of the CRM keeps working |
| notification-service | core-api | `tenant-context` identity check | fails closed with 503 `service_unavailable` |
| core-api, notification-service | PostgreSQL | persistence | core: 500/503; notifications: `/health/ready` reports 503 |

There are no circular dependencies: the notification service depends on the
core API; the core API does not call it (it writes `notifications` rows
directly in its own transactions).

## Module -> table access inside the core API (why it is not split further)

Generated from `this.prisma.<model>` usage per module directory.

| Module | Models it reads or writes |
| --- | --- |
| activities | activity, company, contact, deal, lead, membership |
| leads | activity, auditLog, company, contact, lead, membership, organization, organizationSettings |
| companies | activity, company, deal, membership |
| contacts | company, contact |
| deals | company, deal, pipeline, pipelineStage |
| pipelines | pipeline, pipelineStage |
| dashboard | activity, deal, lead, pipeline |
| reports | activity, auditLog, automationRule, billingInvoice, company, contact, deal, emailMessage, lead, membership, pipeline, vendor |
| invoicing | billingInvoice, billingPayment, billingProduct, billingQuotation, billingReceipt, billingSettings, company, contact |
| emails | contact, emailMessage |
| automations | automationRule, automationRun |
| organizations | auditLog, membership, notification, organization, session, workspaceRole |
| auth | emailToken, globalSecuritySettings, membership, platformAuditLog, session, subscriptionPlan, user |
| billing | additionalSeatPurchase, membership, organization, organizationSubscriptionPlanOverride, subscriptionActivationRequest, subscriptionPayment, subscriptionPlan |
| control-panel | deal, globalSecuritySettings, membership, organization, platformAuditLog, provisioningRequest, session, subscriptionActivationRequest, subscriptionPayment, subscriptionPlan, user |
| partners / provisioning | integrationPartner, partner* tables, platformAuditLog, provisioningRequest, subscriptionPayment, subscriptionPlan, user, organizationSubscriptionPlanOverride |
| demo-data | 18 models across every domain (seed/cleanup tool) |
| notifications (writes) | `activities`, `automations`, `organizations/members` |

Tightly coupled clusters (must stay together until a data/event strategy exists):

1. **Customer & sales core:** leads, contacts, companies, deals, pipelines,
   activities (shared composite `(organizationId, id)` foreign keys).
2. **Tenant & identity:** auth, organizations, memberships, sessions, settings.
3. **Commercial:** billing, invoicing, control-panel, partners, provisioning
   (subscription state gates every request).

Separable today: the notification inbox (done). Next, with preparation: reports
(needs a read model) and audit-log delivery (needs an outbox).
