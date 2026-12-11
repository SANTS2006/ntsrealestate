-- Checkouts started at a payment provider, so unconfirmed ones can be re-checked. Additive; never deleted.
CREATE TABLE "online_payment_sessions" (
  "id"              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "provider"        TEXT NOT NULL DEFAULT 'monime',
  "session_id"      TEXT NOT NULL,
  "invoice_id"      UUID NOT NULL REFERENCES "subscription_invoices" ("id") ON DELETE RESTRICT,
  "organization_id" UUID NOT NULL,
  "status"          TEXT NOT NULL DEFAULT 'pending',
  "last_checked_at" TIMESTAMPTZ,
  "created_at"      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX "online_payment_sessions_session_id_key" ON "online_payment_sessions" ("session_id");
CREATE INDEX "online_payment_sessions_status_created_at_idx" ON "online_payment_sessions" ("status", "created_at");
CREATE INDEX "online_payment_sessions_invoice_id_idx" ON "online_payment_sessions" ("invoice_id");
