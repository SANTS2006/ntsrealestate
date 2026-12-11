-- Each company's own Monime connection (token stored encrypted) and its withdrawals. Additive.
CREATE TABLE "company_monime_connections" (
  "id"                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id"      UUID NOT NULL REFERENCES "organizations" ("id") ON DELETE CASCADE,
  "space_id"             TEXT NOT NULL,
  "financial_account_id" TEXT NOT NULL,
  "access_token_enc"     TEXT NOT NULL,
  "webhook_secret_enc"   TEXT,
  "token_hint"           TEXT NOT NULL,
  "status"               TEXT NOT NULL DEFAULT 'connected',
  "last_verified_at"     TIMESTAMPTZ,
  "last_error"           TEXT,
  "updated_by_id"        UUID,
  "updated_by_name"      TEXT NOT NULL,
  "created_at"           TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX "company_monime_connections_organization_id_key" ON "company_monime_connections" ("organization_id");
CREATE UNIQUE INDEX "company_monime_connections_space_id_key" ON "company_monime_connections" ("space_id");

CREATE TABLE "company_withdrawals" (
  "id"                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id"   UUID NOT NULL,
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
  CONSTRAINT "company_withdrawals_amount_check" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "company_withdrawals_idempotency_key_key" ON "company_withdrawals" ("idempotency_key");
CREATE UNIQUE INDEX "company_withdrawals_organization_id_monime_payout_id_key" ON "company_withdrawals" ("organization_id", "monime_payout_id");
CREATE INDEX "company_withdrawals_organization_id_status_idx" ON "company_withdrawals" ("organization_id", "status");
CREATE INDEX "company_withdrawals_status_created_at_idx" ON "company_withdrawals" ("status", "created_at");
