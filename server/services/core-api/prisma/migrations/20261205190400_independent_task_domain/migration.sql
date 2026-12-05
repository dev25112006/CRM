BEGIN;

CREATE TYPE "task_recurrence_frequency" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY');

CREATE TABLE "task_projects" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "description" TEXT,
  "color" VARCHAR(16) NOT NULL DEFAULT '#6366f1',
  "created_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  "archived_at" TIMESTAMPTZ(3),
  CONSTRAINT "task_projects_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_projects_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_projects_organization_id_created_by_user_id_fkey" FOREIGN KEY ("organization_id", "created_by_user_id")
    REFERENCES "memberships"("organization_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "task_projects_organization_id_id_key" ON "task_projects"("organization_id", "id");
CREATE UNIQUE INDEX "task_projects_organization_id_name_key" ON "task_projects"("organization_id", "name");
CREATE INDEX "task_projects_organization_id_archived_at_created_at_idx" ON "task_projects"("organization_id", "archived_at", "created_at");

CREATE TABLE "task_stages" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "name" VARCHAR(48) NOT NULL,
  "status" "activity_status" NOT NULL DEFAULT 'open',
  "position" INTEGER NOT NULL DEFAULT 0,
  "color" VARCHAR(16) NOT NULL DEFAULT '#6366f1',
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  "archived_at" TIMESTAMPTZ(3),
  CONSTRAINT "task_stages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_stages_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "task_stages_organization_id_id_key" ON "task_stages"("organization_id", "id");
CREATE UNIQUE INDEX "task_stages_organization_id_name_key" ON "task_stages"("organization_id", "name");
CREATE INDEX "task_stages_organization_id_archived_at_position_idx" ON "task_stages"("organization_id", "archived_at", "position");

INSERT INTO "task_stages" ("id", "organization_id", "name", "status", "position", "color", "updated_at")
SELECT gen_random_uuid(), organization."id", stage."name", stage."status", stage."position", stage."color", CURRENT_TIMESTAMP
FROM "organizations" organization
CROSS JOIN (VALUES
  ('To do', 'open'::"activity_status", 0, '#64748b'),
  ('In progress', 'in_progress'::"activity_status", 1, '#3b82f6'),
  ('Review', 'in_progress'::"activity_status", 2, '#f59e0b'),
  ('Done', 'completed'::"activity_status", 3, '#22c55e'),
  ('Cancelled', 'cancelled'::"activity_status", 4, '#94a3b8')
) AS stage("name", "status", "position", "color");

CREATE TABLE "tasks" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "project_id" UUID,
  "stage_id" UUID NOT NULL,
  "parent_task_id" UUID,
  "recurrence_parent_id" UUID,
  "recurrence_frequency" "task_recurrence_frequency",
  "recurrence_interval" INTEGER NOT NULL DEFAULT 1,
  "recurrence_end_at" TIMESTAMPTZ(3),
  "category" "activity_category",
  "title" VARCHAR(160) NOT NULL,
  "description" TEXT,
  "status" "activity_status" NOT NULL DEFAULT 'open',
  "priority" "activity_priority" NOT NULL DEFAULT 'normal',
  "due_at" TIMESTAMPTZ(3),
  "completed_at" TIMESTAMPTZ(3),
  "assigned_to_user_id" UUID,
  "related_to_type" "related_record_type",
  "related_to_id" UUID,
  "created_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  "archived_at" TIMESTAMPTZ(3),
  CONSTRAINT "tasks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tasks_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tasks_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id")
    REFERENCES "task_projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "tasks_organization_id_stage_id_fkey" FOREIGN KEY ("organization_id", "stage_id")
    REFERENCES "task_stages"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "tasks_organization_id_assigned_to_user_id_fkey" FOREIGN KEY ("organization_id", "assigned_to_user_id")
    REFERENCES "memberships"("organization_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "tasks_organization_id_created_by_user_id_fkey" FOREIGN KEY ("organization_id", "created_by_user_id")
    REFERENCES "memberships"("organization_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "tasks_organization_id_id_key" ON "tasks"("organization_id", "id");
ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_organization_id_parent_task_id_fkey"
  FOREIGN KEY ("organization_id", "parent_task_id")
  REFERENCES "tasks"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "tasks_organization_id_recurrence_parent_id_fkey"
  FOREIGN KEY ("organization_id", "recurrence_parent_id")
  REFERENCES "tasks"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE UNIQUE INDEX "tasks_organization_id_recurrence_parent_id_key" ON "tasks"("organization_id", "recurrence_parent_id");
CREATE INDEX "tasks_organization_id_archived_at_due_at_idx" ON "tasks"("organization_id", "archived_at", "due_at");
CREATE INDEX "tasks_organization_id_status_archived_at_idx" ON "tasks"("organization_id", "status", "archived_at");
CREATE INDEX "tasks_organization_id_assigned_to_user_id_archived_at_idx" ON "tasks"("organization_id", "assigned_to_user_id", "archived_at");
CREATE INDEX "tasks_organization_id_project_id_archived_at_idx" ON "tasks"("organization_id", "project_id", "archived_at");
CREATE INDEX "tasks_organization_id_related_to_type_related_to_id_idx" ON "tasks"("organization_id", "related_to_type", "related_to_id");

INSERT INTO "tasks" (
  "id", "organization_id", "stage_id", "category", "title", "description", "status", "priority",
  "due_at", "completed_at", "assigned_to_user_id", "related_to_type", "related_to_id",
  "created_by_user_id", "created_at", "updated_at", "archived_at"
)
SELECT
  activity."id", activity."organization_id", stage."id", activity."category", activity."title",
  activity."description", activity."status", activity."priority", activity."due_at",
  activity."completed_at", activity."assigned_to_user_id", activity."related_to_type",
  activity."related_to_id", activity."created_by_user_id", activity."created_at",
  activity."updated_at", activity."archived_at"
FROM "activities" activity
JOIN "task_stages" stage
  ON stage."organization_id" = activity."organization_id"
 AND stage."name" = CASE activity."status"
   WHEN 'in_progress' THEN 'In progress'
   WHEN 'completed' THEN 'Done'
   WHEN 'cancelled' THEN 'Cancelled'
   ELSE 'To do'
 END
WHERE activity."type" = 'task';

CREATE TABLE "task_checklist_items" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "task_id" UUID NOT NULL,
  "title" VARCHAR(240) NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  "completed_at" TIMESTAMPTZ(3),
  "completed_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_checklist_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_checklist_items_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_checklist_items_organization_id_task_id_fkey" FOREIGN KEY ("organization_id", "task_id")
    REFERENCES "tasks"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_checklist_items_organization_id_completed_by_user_id_fkey" FOREIGN KEY ("organization_id", "completed_by_user_id")
    REFERENCES "memberships"("organization_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "task_checklist_items_organization_id_id_key" ON "task_checklist_items"("organization_id", "id");
CREATE INDEX "task_checklist_items_organization_id_task_id_position_idx" ON "task_checklist_items"("organization_id", "task_id", "position");

CREATE TABLE "task_dependencies" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "task_id" UUID NOT NULL,
  "depends_on_task_id" UUID NOT NULL,
  "created_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_dependencies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_dependencies_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_dependencies_organization_id_task_id_fkey" FOREIGN KEY ("organization_id", "task_id")
    REFERENCES "tasks"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_dependencies_organization_id_depends_on_task_id_fkey" FOREIGN KEY ("organization_id", "depends_on_task_id")
    REFERENCES "tasks"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_dependencies_organization_id_created_by_user_id_fkey" FOREIGN KEY ("organization_id", "created_by_user_id")
    REFERENCES "memberships"("organization_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "task_dependencies_organization_id_task_id_depends_on_task_id_key" ON "task_dependencies"("organization_id", "task_id", "depends_on_task_id");
CREATE INDEX "task_dependencies_organization_id_depends_on_task_id_idx" ON "task_dependencies"("organization_id", "depends_on_task_id");

CREATE TABLE "task_templates" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "title" VARCHAR(160) NOT NULL,
  "description" TEXT,
  "priority" "activity_priority" NOT NULL DEFAULT 'normal',
  "checklist_items" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "created_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  "archived_at" TIMESTAMPTZ(3),
  CONSTRAINT "task_templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_templates_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_templates_organization_id_created_by_user_id_fkey" FOREIGN KEY ("organization_id", "created_by_user_id")
    REFERENCES "memberships"("organization_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "task_templates_organization_id_id_key" ON "task_templates"("organization_id", "id");
CREATE UNIQUE INDEX "task_templates_organization_id_name_key" ON "task_templates"("organization_id", "name");
CREATE INDEX "task_templates_organization_id_archived_at_created_at_idx" ON "task_templates"("organization_id", "archived_at", "created_at");

CREATE TABLE "task_comments" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "task_id" UUID NOT NULL,
  "author_user_id" UUID NOT NULL,
  "body" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_comments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_comments_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_comments_organization_id_task_id_fkey" FOREIGN KEY ("organization_id", "task_id")
    REFERENCES "tasks"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_comments_organization_id_author_user_id_fkey" FOREIGN KEY ("organization_id", "author_user_id")
    REFERENCES "memberships"("organization_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "task_comments_organization_id_id_key" ON "task_comments"("organization_id", "id");
CREATE INDEX "task_comments_organization_id_task_id_created_at_idx" ON "task_comments"("organization_id", "task_id", "created_at");

CREATE TABLE "task_history" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "task_id" UUID NOT NULL,
  "actor_user_id" UUID NOT NULL,
  "action" VARCHAR(48) NOT NULL,
  "from_value" VARCHAR(500),
  "to_value" VARCHAR(500),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_history_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_history_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_history_organization_id_task_id_fkey" FOREIGN KEY ("organization_id", "task_id")
    REFERENCES "tasks"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_history_organization_id_actor_user_id_fkey" FOREIGN KEY ("organization_id", "actor_user_id")
    REFERENCES "memberships"("organization_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "task_history_organization_id_id_key" ON "task_history"("organization_id", "id");
CREATE INDEX "task_history_organization_id_task_id_created_at_idx" ON "task_history"("organization_id", "task_id", "created_at");

INSERT INTO "task_comments" ("id", "organization_id", "task_id", "author_user_id", "body", "created_at")
SELECT comment."id", comment."organization_id", comment."activity_id", comment."author_user_id", comment."body", comment."created_at"
FROM "activity_comments" comment
JOIN "activities" activity ON activity."organization_id" = comment."organization_id" AND activity."id" = comment."activity_id"
WHERE activity."type" = 'task';

INSERT INTO "task_history" ("id", "organization_id", "task_id", "actor_user_id", "action", "from_value", "to_value", "created_at")
SELECT history."id", history."organization_id", history."activity_id", history."actor_user_id", history."action", history."from_value", history."to_value", history."created_at"
FROM "activity_history" history
JOIN "activities" activity ON activity."organization_id" = history."organization_id" AND activity."id" = history."activity_id"
WHERE activity."type" = 'task';

ALTER TABLE "notifications" ADD COLUMN "task_id" UUID;
UPDATE "notifications" notification
SET "task_id" = notification."activity_id", "activity_id" = NULL
FROM "activities" activity
WHERE notification."organization_id" = activity."organization_id"
  AND notification."activity_id" = activity."id"
  AND activity."type" = 'task';
ALTER TABLE "notifications"
  ADD CONSTRAINT "notifications_organization_id_task_id_fkey"
  FOREIGN KEY ("organization_id", "task_id") REFERENCES "tasks"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "automation_runs" ADD COLUMN "task_id" UUID;
ALTER TABLE "automation_runs" ALTER COLUMN "activity_id" DROP NOT NULL;
UPDATE "automation_runs" run
SET "task_id" = run."activity_id"
FROM "activities" activity
WHERE run."organization_id" = activity."organization_id"
  AND run."activity_id" = activity."id"
  AND activity."type" = 'task';
ALTER TABLE "automation_runs"
  ADD CONSTRAINT "automation_runs_organization_id_task_id_fkey"
  FOREIGN KEY ("organization_id", "task_id") REFERENCES "tasks"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "activities" DROP CONSTRAINT "activities_organization_id_linked_task_id_fkey";
ALTER TABLE "activities"
  ADD CONSTRAINT "activities_organization_id_linked_task_id_fkey"
  FOREIGN KEY ("organization_id", "linked_task_id") REFERENCES "tasks"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

UPDATE "audit_logs" log
SET "resource_type" = 'task'
FROM "activities" activity
WHERE log."organization_id" = activity."organization_id"
  AND log."resource_id" = activity."id"
  AND log."resource_type" = 'activity'
  AND activity."type" = 'task';

DELETE FROM "activity_comments" comment
USING "activities" activity
WHERE comment."organization_id" = activity."organization_id"
  AND comment."activity_id" = activity."id"
  AND activity."type" = 'task';
DELETE FROM "activity_history" history
USING "activities" activity
WHERE history."organization_id" = activity."organization_id"
  AND history."activity_id" = activity."id"
  AND activity."type" = 'task';
DELETE FROM "activities" WHERE "type" = 'task';

COMMIT;
