BEGIN;

ALTER TABLE "subscription_plans"
ALTER COLUMN "modules"
SET DEFAULT ARRAY['leads', 'contacts', 'companies', 'deals', 'activities', 'tasks', 'vendors', 'billing-invoicing', 'team', 'automation', 'email', 'reports', 'audit-logs', 'settings']::TEXT[];

UPDATE "subscription_plans"
SET "modules" = array_append("modules", 'tasks')
WHERE 'activities' = ANY("modules")
  AND NOT ('tasks' = ANY("modules"));

UPDATE "organization_subscription_plan_overrides"
SET "modules" = array_append("modules", 'tasks')
WHERE 'activities' = ANY("modules")
  AND NOT ('tasks' = ANY("modules"));

COMMIT;
