-- Subscription invoices and manual payments. Additive; financial rows are never deleted (RESTRICT).

CREATE TYPE "SubscriptionInvoiceStatus" AS ENUM ('open', 'paid', 'void');
CREATE TYPE "SubscriptionPaymentStatus" AS ENUM ('confirmed', 'reversed');

CREATE TABLE "subscription_invoices" (
  "id"              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "number"          TEXT NOT NULL,
  "organization_id" UUID NOT NULL,
  "subscription_id" UUID NOT NULL REFERENCES "tenant_subscriptions" ("id") ON DELETE RESTRICT,
  "plan_id"         UUID NOT NULL,
  "plan_name"       TEXT NOT NULL,
  "interval"        "BillingInterval" NOT NULL,
  "amount"          DECIMAL(14, 2) NOT NULL,
  "currency"        TEXT NOT NULL,
  "status"          "SubscriptionInvoiceStatus" NOT NULL DEFAULT 'open',
  "period_start"    TIMESTAMPTZ NOT NULL,
  "period_end"      TIMESTAMPTZ NOT NULL,
  "due_date"        TIMESTAMPTZ NOT NULL,
  "paid_at"         TIMESTAMPTZ,
  "voided_at"       TIMESTAMPTZ,
  "void_reason"     TEXT,
  "created_by_id"   UUID,
  "created_by_name" TEXT NOT NULL,
  "created_at"      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "subscription_invoices_amount_check" CHECK ("amount" >= 0)
);
CREATE UNIQUE INDEX "subscription_invoices_number_key" ON "subscription_invoices" ("number");
CREATE UNIQUE INDEX "subscription_invoices_subscription_id_period_start_key" ON "subscription_invoices" ("subscription_id", "period_start");
CREATE INDEX "subscription_invoices_organization_id_status_idx" ON "subscription_invoices" ("organization_id", "status");
CREATE INDEX "subscription_invoices_status_due_date_idx" ON "subscription_invoices" ("status", "due_date");

CREATE TABLE "subscription_payments" (
  "id"               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "invoice_id"       UUID NOT NULL REFERENCES "subscription_invoices" ("id") ON DELETE RESTRICT,
  "organization_id"  UUID NOT NULL,
  "amount"           DECIMAL(14, 2) NOT NULL,
  "currency"         TEXT NOT NULL,
  "method"           "PaymentMethod" NOT NULL,
  "provider"         TEXT NOT NULL DEFAULT 'manual',
  "reference"        TEXT,
  "note"             TEXT,
  "status"           "SubscriptionPaymentStatus" NOT NULL DEFAULT 'confirmed',
  "received_at"      TIMESTAMPTZ NOT NULL,
  "recorded_by_id"   UUID,
  "recorded_by_name" TEXT NOT NULL,
  "reversed_at"      TIMESTAMPTZ,
  "reversal_reason"  TEXT,
  "created_at"       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "subscription_payments_amount_check" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "subscription_payments_organization_id_method_reference_key" ON "subscription_payments" ("organization_id", "method", "reference");
CREATE INDEX "subscription_payments_invoice_id_idx" ON "subscription_payments" ("invoice_id");
CREATE INDEX "subscription_payments_organization_id_received_at_idx" ON "subscription_payments" ("organization_id", "received_at");
