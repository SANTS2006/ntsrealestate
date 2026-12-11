-- Company lifecycle: soft delete, the reason for the last status change, and a status history.
-- Additive: a new enum value, nullable columns and one new table.

ALTER TYPE "OrganizationStatus" ADD VALUE IF NOT EXISTS 'deleted';

ALTER TABLE "organizations" ADD COLUMN "status_reason" TEXT;
ALTER TABLE "organizations" ADD COLUMN "status_changed_at" TIMESTAMPTZ;
ALTER TABLE "organizations" ADD COLUMN "status_changed_by_name" TEXT;
ALTER TABLE "organizations" ADD COLUMN "deleted_at" TIMESTAMPTZ;

CREATE TABLE "organization_status_history" (
  "id"              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "from_status"     "OrganizationStatus" NOT NULL,
  "to_status"       "OrganizationStatus" NOT NULL,
  "reason"          TEXT,
  "actor_id"        UUID,
  "actor_name"      TEXT NOT NULL,
  "created_at"      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX "organization_status_history_organization_id_created_at_idx" ON "organization_status_history" ("organization_id", "created_at");
