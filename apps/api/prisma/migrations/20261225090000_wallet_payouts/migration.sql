-- CreateTable
CREATE TABLE "wallet" (
    "id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "mobile" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "name_check" TEXT,
    "confirmed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_id" UUID NOT NULL,
    "amount_paisa" BIGINT NOT NULL,
    "rail" TEXT NOT NULL,
    "party_id" UUID,
    "payee_name" TEXT NOT NULL,
    "provider" TEXT,
    "account" TEXT,
    "title" TEXT NOT NULL,
    "decision_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'READY',
    "hold" TEXT,
    "reason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "allowed_by_user_id" UUID,
    "allowed_account" TEXT,
    "next_try_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_try" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "payout_id" UUID NOT NULL,
    "no" INTEGER NOT NULL,
    "reference" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "amount_paisa" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "reason" TEXT,
    "asked" INTEGER NOT NULL DEFAULT 0,
    "sent_at" TIMESTAMP(3) NOT NULL,
    "settled_at" TIMESTAMP(3),

    CONSTRAINT "payout_try_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mock_transfer" (
    "reference" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "amount_paisa" BIGINT NOT NULL,
    "status" TEXT NOT NULL,
    "sent_count" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mock_transfer_pkey" PRIMARY KEY ("reference")
);

-- CreateIndex
CREATE INDEX "wallet_party_id_status_idx" ON "wallet"("party_id", "status");

-- CreateIndex
CREATE INDEX "payout_status_next_try_at_idx" ON "payout"("status", "next_try_at");

-- CreateIndex
CREATE INDEX "payout_tenant_id_status_idx" ON "payout"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "payout_tenant_id_source_type_source_id_key" ON "payout"("tenant_id", "source_type", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "payout_try_reference_key" ON "payout_try"("reference");

-- CreateIndex
CREATE INDEX "payout_try_tenant_id_account_sent_at_idx" ON "payout_try"("tenant_id", "account", "sent_at");

-- CreateIndex
CREATE INDEX "payout_try_tenant_id_sent_at_idx" ON "payout_try"("tenant_id", "sent_at");

-- CreateIndex
CREATE UNIQUE INDEX "payout_try_payout_id_no_key" ON "payout_try"("payout_id", "no");

-- AddForeignKey
ALTER TABLE "payout_try" ADD CONSTRAINT "payout_try_payout_id_fkey" FOREIGN KEY ("payout_id") REFERENCES "payout"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================
-- Money on its way to people (ADR-023)
-- ============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['payout','payout_try'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_bypass() OR tenant_id = app_tenant()) WITH CHECK (app_bypass() OR tenant_id = app_tenant())', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rokkhok_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON wallet, payout, payout_try, mock_transfer TO rokkhok_app;
  END IF;
END $$;

ALTER TABLE wallet ADD CONSTRAINT wallet_status CHECK (status IN ('PENDING','ACTIVE','REPLACED'));
ALTER TABLE wallet ADD CONSTRAINT wallet_confirmed CHECK (status = 'PENDING' OR (confirmed_at IS NOT NULL AND name_check IS NOT NULL));
CREATE UNIQUE INDEX wallet_one_active ON wallet (party_id) WHERE status = 'ACTIVE';

ALTER TABLE payout ADD CONSTRAINT payout_status CHECK (status IN ('READY','SENT','PAID','FAILED','UNCLEAR'));
ALTER TABLE payout ADD CONSTRAINT payout_rail CHECK (rail IN ('WALLET','BANK'));
ALTER TABLE payout ADD CONSTRAINT payout_amount CHECK (amount_paisa > 0);
ALTER TABLE payout ADD CONSTRAINT payout_paid CHECK ((status = 'PAID') = (paid_at IS NOT NULL));
CREATE TRIGGER payout_final BEFORE UPDATE OR DELETE ON payout FOR EACH ROW EXECUTE FUNCTION final_row('PAID');
CREATE OR REPLACE FUNCTION payout_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.amount_paisa, NEW.source_type, NEW.source_id, NEW.tenant_id, NEW.decision_id) IS DISTINCT FROM (OLD.amount_paisa, OLD.source_type, OLD.source_id, OLD.tenant_id, OLD.decision_id)
    THEN RAISE EXCEPTION 'what a payout is for, and how much, cannot be edited'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payout_fixed BEFORE UPDATE ON payout FOR EACH ROW EXECUTE FUNCTION payout_fixed();

ALTER TABLE payout_try ADD CONSTRAINT payout_try_status CHECK (status IN ('SENT','UNCLEAR','PAID','FAILED'));
-- The rule that matters most: while one attempt is open, unclear or paid, no second one can exist.
CREATE UNIQUE INDEX payout_try_one_open ON payout_try (payout_id) WHERE status <> 'FAILED';
CREATE TRIGGER payout_try_final BEFORE UPDATE OR DELETE ON payout_try FOR EACH ROW EXECUTE FUNCTION final_row('PAID','FAILED');
CREATE OR REPLACE FUNCTION payout_try_amount() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.amount_paisa <> (SELECT amount_paisa FROM payout WHERE id = NEW.payout_id AND tenant_id = NEW.tenant_id) THEN RAISE EXCEPTION 'an attempt must send exactly the amount of its payout'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payout_try_amount BEFORE INSERT ON payout_try FOR EACH ROW EXECUTE FUNCTION payout_try_amount();

-- A refund that was released and is on its way
ALTER TABLE obligation DROP CONSTRAINT obligation_status;
ALTER TABLE obligation ADD CONSTRAINT obligation_status CHECK (status IN ('DUE','PAID','CANCELLED') OR (kind = 'REFUND' AND status IN ('PENDING_RELEASE','SENDING')));
