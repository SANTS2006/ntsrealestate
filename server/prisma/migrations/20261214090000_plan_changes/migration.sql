-- Plan changes: scheduled downgrades/interval changes and prorated upgrade invoices. Additive.
ALTER TABLE "tenant_subscriptions" ADD COLUMN "pending_plan_id" UUID;
ALTER TABLE "tenant_subscriptions" ADD COLUMN "pending_interval" "BillingInterval";
ALTER TABLE "subscription_invoices" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'renewal';
ALTER TABLE "subscription_invoices" ADD COLUMN "target_plan_id" UUID;
