-- Subscription plans, versioned pricing and per-company subscriptions.
-- Additive only. Existing companies get no subscription row, which the app
-- treats as "no plan limits" so nothing changes for them until a plan is assigned.

CREATE TYPE "PlanStatus" AS ENUM ('active', 'inactive', 'archived');
CREATE TYPE "BillingInterval" AS ENUM ('monthly', 'annual');
CREATE TYPE "SubscriptionStatus" AS ENUM ('trialing', 'active', 'past_due', 'suspended', 'expired', 'cancelled');

CREATE TABLE "subscription_plans" (
  "id"             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "code"           TEXT NOT NULL,
  "name"           TEXT NOT NULL,
  "description"    TEXT,
  "status"         "PlanStatus" NOT NULL DEFAULT 'active',
  "currency"       TEXT NOT NULL DEFAULT 'SLE',
  "max_properties" INTEGER,
  "max_users"      INTEGER,
  "trial_enabled"  BOOLEAN NOT NULL DEFAULT true,
  "trial_days"     INTEGER NOT NULL DEFAULT 14,
  "features"       TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "is_public"      BOOLEAN NOT NULL DEFAULT true,
  "archived_at"    TIMESTAMPTZ,
  "created_by_id"  UUID,
  "created_at"     TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX "subscription_plans_code_key" ON "subscription_plans" ("code");
CREATE INDEX "subscription_plans_status_idx" ON "subscription_plans" ("status");

CREATE TABLE "plan_prices" (
  "id"                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "plan_id"           UUID NOT NULL REFERENCES "subscription_plans" ("id") ON DELETE CASCADE,
  "interval"          "BillingInterval" NOT NULL,
  "amount"            DECIMAL(14, 2) NOT NULL,
  "currency"          TEXT NOT NULL,
  "effective_from"    TIMESTAMPTZ NOT NULL,
  "previous_amount"   DECIMAL(14, 2),
  "previous_currency" TEXT,
  "reason"            TEXT,
  "changed_by_id"     UUID,
  "changed_by_name"   TEXT NOT NULL,
  "created_at"        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "plan_prices_amount_check" CHECK ("amount" >= 0)
);
CREATE INDEX "plan_prices_plan_id_interval_effective_from_idx" ON "plan_prices" ("plan_id", "interval", "effective_from");

CREATE TABLE "tenant_subscriptions" (
  "id"                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id"      UUID NOT NULL REFERENCES "organizations" ("id") ON DELETE CASCADE,
  "plan_id"              UUID NOT NULL REFERENCES "subscription_plans" ("id") ON DELETE RESTRICT,
  "status"               "SubscriptionStatus" NOT NULL DEFAULT 'trialing',
  "interval"             "BillingInterval" NOT NULL DEFAULT 'monthly',
  "price_amount"         DECIMAL(14, 2) NOT NULL,
  "price_currency"       TEXT NOT NULL,
  "trial_started_at"     TIMESTAMPTZ,
  "trial_ends_at"        TIMESTAMPTZ,
  "current_period_start" TIMESTAMPTZ,
  "current_period_end"   TIMESTAMPTZ,
  "cancelled_at"         TIMESTAMPTZ,
  "created_at"           TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "tenant_subscriptions_price_check" CHECK ("price_amount" >= 0)
);
CREATE UNIQUE INDEX "tenant_subscriptions_organization_id_key" ON "tenant_subscriptions" ("organization_id");
CREATE INDEX "tenant_subscriptions_plan_id_status_idx" ON "tenant_subscriptions" ("plan_id", "status");
CREATE INDEX "tenant_subscriptions_status_trial_ends_at_idx" ON "tenant_subscriptions" ("status", "trial_ends_at");

CREATE TABLE "subscription_events" (
  "id"              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "subscription_id" UUID NOT NULL REFERENCES "tenant_subscriptions" ("id") ON DELETE CASCADE,
  "organization_id" UUID NOT NULL,
  "type"            TEXT NOT NULL,
  "from_plan_id"    UUID,
  "to_plan_id"      UUID,
  "from_status"     "SubscriptionStatus",
  "to_status"       "SubscriptionStatus",
  "details"         JSONB,
  "reason"          TEXT,
  "actor_id"        UUID,
  "actor_name"      TEXT NOT NULL,
  "created_at"      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX "subscription_events_subscription_id_created_at_idx" ON "subscription_events" ("subscription_id", "created_at");
CREATE INDEX "subscription_events_organization_id_created_at_idx" ON "subscription_events" ("organization_id", "created_at");
