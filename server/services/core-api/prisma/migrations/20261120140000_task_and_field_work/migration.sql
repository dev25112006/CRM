BEGIN;

CREATE TYPE "activity_category" AS ENUM (
  'general',
  'follow_up',
  'demo',
  'field_visit',
  'lead_verification',
  'customer_meeting',
  'other'
);

ALTER TABLE "activities"
  ADD COLUMN "category" "activity_category",
  ADD COLUMN "duration_minutes" INTEGER,
  ADD COLUMN "meeting_type" VARCHAR(64),
  ADD COLUMN "location" VARCHAR(500),
  ADD COLUMN "linked_task_id" UUID;

ALTER TABLE "activities"
  ADD CONSTRAINT "activities_organization_id_linked_task_id_fkey"
  FOREIGN KEY ("organization_id", "linked_task_id")
  REFERENCES "activities"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "workspace_roles" ADD COLUMN "permissions" JSONB;

CREATE TABLE "lead_assignment_history" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "lead_id" UUID NOT NULL,
  "from_user_id" UUID,
  "to_user_id" UUID NOT NULL,
  "actor_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "lead_assignment_history_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "lead_assignment_history_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "lead_assignment_history_organization_id_lead_id_fkey"
    FOREIGN KEY ("organization_id", "lead_id") REFERENCES "leads"("organization_id", "id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "lead_assignment_history_organization_id_to_user_id_fkey"
    FOREIGN KEY ("organization_id", "to_user_id") REFERENCES "memberships"("organization_id", "user_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "lead_assignment_history_organization_id_actor_user_id_fkey"
    FOREIGN KEY ("organization_id", "actor_user_id") REFERENCES "memberships"("organization_id", "user_id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "activity_comments" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "activity_id" UUID NOT NULL,
  "author_user_id" UUID NOT NULL,
  "body" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "activity_comments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "activity_comments_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "activity_comments_organization_id_activity_id_fkey"
    FOREIGN KEY ("organization_id", "activity_id") REFERENCES "activities"("organization_id", "id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "activity_comments_organization_id_author_user_id_fkey"
    FOREIGN KEY ("organization_id", "author_user_id") REFERENCES "memberships"("organization_id", "user_id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "activity_history" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "activity_id" UUID NOT NULL,
  "actor_user_id" UUID NOT NULL,
  "action" VARCHAR(48) NOT NULL,
  "from_value" VARCHAR(500),
  "to_value" VARCHAR(500),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "activity_history_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "activity_history_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "activity_history_organization_id_activity_id_fkey"
    FOREIGN KEY ("organization_id", "activity_id") REFERENCES "activities"("organization_id", "id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "activity_history_organization_id_actor_user_id_fkey"
    FOREIGN KEY ("organization_id", "actor_user_id") REFERENCES "memberships"("organization_id", "user_id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "activities_organization_id_category_archived_at_idx"
  ON "activities"("organization_id", "category", "archived_at");
CREATE UNIQUE INDEX "activities_organization_id_linked_task_id_key"
  ON "activities"("organization_id", "linked_task_id");
CREATE INDEX "lead_assignment_history_organization_id_lead_id_created_at_idx"
  ON "lead_assignment_history"("organization_id", "lead_id", "created_at");
CREATE INDEX "lead_assignment_history_organization_id_to_user_id_created_at_idx"
  ON "lead_assignment_history"("organization_id", "to_user_id", "created_at");
CREATE INDEX "activity_comments_organization_id_activity_id_created_at_idx"
  ON "activity_comments"("organization_id", "activity_id", "created_at");
CREATE INDEX "activity_history_organization_id_activity_id_created_at_idx"
  ON "activity_history"("organization_id", "activity_id", "created_at");

COMMIT;
