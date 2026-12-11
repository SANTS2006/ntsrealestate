-- Withdrawals from the platform's own payment account. Additive; rows are never deleted.
CREATE TABLE "platform_withdrawals" (
  "id"                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "amount"            DECIMAL(14, 2) NOT NULL,
  "currency"          TEXT NOT NULL,
  "destination"       JSONB NOT NULL,
  "status"            TEXT NOT NULL DEFAULT 'requested',
  "idempotency_key"   TEXT NOT NULL,
  "monime_payout_id"  TEXT,
  "failure_code"      TEXT,
  "failure_message"   TEXT,
  "fees"              JSONB,
  "requested_by_id"   UUID,
  "requested_by_name" TEXT NOT NULL,
  "last_checked_at"   TIMESTAMPTZ,
  "completed_at"      TIMESTAMPTZ,
  "created_at"        TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "platform_withdrawals_amount_check" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "platform_withdrawals_idempotency_key_key" ON "platform_withdrawals" ("idempotency_key");
CREATE UNIQUE INDEX "platform_withdrawals_monime_payout_id_key" ON "platform_withdrawals" ("monime_payout_id");
CREATE INDEX "platform_withdrawals_status_created_at_idx" ON "platform_withdrawals" ("status", "created_at");
