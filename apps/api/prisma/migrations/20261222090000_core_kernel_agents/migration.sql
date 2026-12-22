-- CreateTable
CREATE TABLE "policy_version" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "effective_from" TIMESTAMP(3) NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "net_paisa" BIGINT NOT NULL,
    "vat_paisa" BIGINT NOT NULL,
    "stamp_paisa" BIGINT NOT NULL,
    "fee_paisa" BIGINT NOT NULL,
    "total_paisa" BIGINT NOT NULL,
    "cohort" INTEGER NOT NULL,
    "fund" TEXT NOT NULL,
    "risk_district" TEXT,
    "risk_lat" DOUBLE PRECISION,
    "risk_lng" DOUBLE PRECISION,
    "snapshot" JSONB NOT NULL,
    "decision_id" UUID,
    "actor_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policy_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_account" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_bn" TEXT NOT NULL,
    "type" TEXT NOT NULL,

    CONSTRAINT "ledger_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entry" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "entry_date" TIMESTAMP(3) NOT NULL,
    "kind" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_id" UUID NOT NULL,
    "policy_id" UUID,
    "claim_id" UUID,
    "decision_id" UUID,
    "reverses_entry_id" UUID,
    "correlation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "tx_id" BIGINT NOT NULL DEFAULT txid_current(),

    CONSTRAINT "ledger_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_line" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "account_code" TEXT NOT NULL,
    "debit_paisa" BIGINT NOT NULL,
    "credit_paisa" BIGINT NOT NULL,
    "fund" TEXT NOT NULL,
    "business_line" TEXT NOT NULL,
    "cohort" INTEGER,

    CONSTRAINT "ledger_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "decision" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "outcome" TEXT NOT NULL,
    "actor_type" TEXT NOT NULL,
    "actor_user_id" UUID,
    "agent_code" TEXT,
    "agent_run_id" UUID,
    "authority" TEXT,
    "rule_ref" TEXT,
    "amount_paisa" BIGINT,
    "limit_paisa" BIGINT,
    "reason" TEXT,
    "evidence_ids" UUID[],
    "decided_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "decision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sha256" TEXT,
    "captured_at" TIMESTAMP(3),
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "detail" JSONB NOT NULL,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_fingerprint" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "seal_no" INTEGER NOT NULL,
    "from_seq" INTEGER NOT NULL,
    "to_seq" INTEGER NOT NULL,
    "entry_count" INTEGER NOT NULL,
    "debit_paisa" BIGINT NOT NULL,
    "prev_hash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "sealed_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "book_fingerprint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_bn" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "job" TEXT NOT NULL,
    "release" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "max_level" INTEGER NOT NULL,
    "limit_paisa" BIGINT NOT NULL,
    "tools" TEXT[],
    "prompt_version" TEXT,
    "supervisor_role" TEXT NOT NULL,
    "daily_budget_micro_usd" BIGINT NOT NULL,
    "signed_by_user_id" UUID,
    "licence_expires_at" TIMESTAMP(3),
    "suspended_by_user_id" UUID,
    "suspended_reason" TEXT,
    "last_eval" JSONB,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_run" (
    "id" UUID NOT NULL,
    "tenant_id" UUID,
    "agent_code" TEXT NOT NULL,
    "user_id" UUID,
    "subject_type" TEXT,
    "subject_id" UUID,
    "status" TEXT NOT NULL,
    "block_reason" TEXT,
    "provider" TEXT NOT NULL,
    "model" TEXT,
    "prompt_version" TEXT NOT NULL,
    "input_hash" TEXT NOT NULL,
    "output" JSONB NOT NULL,
    "confidence" DOUBLE PRECISION,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_micro_usd" BIGINT NOT NULL DEFAULT 0,
    "latency_ms" INTEGER NOT NULL DEFAULT 0,
    "human_override" JSONB,
    "correlation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_action" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "agent_code" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "amount_paisa" BIGINT,
    "status" TEXT NOT NULL,
    "block_reason" TEXT,
    "subject_type" TEXT,
    "subject_id" UUID,
    "decided_by_user_id" UUID,
    "decided_at" TIMESTAMP(3),
    "decision_id" UUID,
    "result" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_action_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "policy_version_tenant_id_policy_id_idx" ON "policy_version"("tenant_id", "policy_id");

-- CreateIndex
CREATE UNIQUE INDEX "policy_version_policy_id_version_no_key" ON "policy_version"("policy_id", "version_no");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_account_tenant_id_code_key" ON "ledger_account"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entry_reverses_entry_id_key" ON "ledger_entry"("reverses_entry_id");

-- CreateIndex
CREATE INDEX "ledger_entry_tenant_id_policy_id_idx" ON "ledger_entry"("tenant_id", "policy_id");

-- CreateIndex
CREATE INDEX "ledger_entry_tenant_id_claim_id_idx" ON "ledger_entry"("tenant_id", "claim_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entry_tenant_id_seq_key" ON "ledger_entry"("tenant_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entry_tenant_id_kind_source_type_source_id_key" ON "ledger_entry"("tenant_id", "kind", "source_type", "source_id");

-- CreateIndex
CREATE INDEX "ledger_line_tenant_id_account_code_idx" ON "ledger_line"("tenant_id", "account_code");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_line_entry_id_line_no_key" ON "ledger_line"("entry_id", "line_no");

-- CreateIndex
CREATE INDEX "decision_tenant_id_subject_type_subject_id_idx" ON "decision"("tenant_id", "subject_type", "subject_id");

-- CreateIndex
CREATE INDEX "evidence_tenant_id_subject_type_subject_id_idx" ON "evidence"("tenant_id", "subject_type", "subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "book_fingerprint_tenant_id_seal_no_key" ON "book_fingerprint"("tenant_id", "seal_no");

-- CreateIndex
CREATE UNIQUE INDEX "agent_tenant_id_code_key" ON "agent"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "agent_run_tenant_id_agent_code_created_at_idx" ON "agent_run"("tenant_id", "agent_code", "created_at");

-- CreateIndex
CREATE INDEX "agent_action_tenant_id_status_idx" ON "agent_action"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "agent_action_run_id_idx" ON "agent_action"("run_id");

-- AddForeignKey
ALTER TABLE "ledger_line" ADD CONSTRAINT "ledger_line_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "ledger_entry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_line" ADD CONSTRAINT "ledger_line_tenant_id_account_code_fkey" FOREIGN KEY ("tenant_id", "account_code") REFERENCES "ledger_account"("tenant_id", "code") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================
-- ai_decision_log becomes agent_run (adds tenant, cost, confidence, human override). Rows are kept.
-- ============================================================================
INSERT INTO agent_run (id, agent_code, user_id, status, provider, prompt_version, input_hash, output, created_at)
  SELECT id, capability, user_id, 'OK', provider, prompt_version, input_hash, output, created_at FROM ai_decision_log;
DROP TABLE ai_decision_log;

-- ============================================================================
-- Tenant isolation and runtime grants (ADR-002)
-- ============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['policy_version','ledger_account','ledger_entry','ledger_line','decision','evidence','book_fingerprint','agent','agent_run','agent_action'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_bypass() OR tenant_id = app_tenant()) WITH CHECK (app_bypass() OR tenant_id = app_tenant())', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rokkhok_app') THEN
      EXECUTE format('GRANT SELECT, INSERT ON %I TO rokkhok_app', t);
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON %I FROM rokkhok_app', t);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rokkhok_app') THEN
    GRANT UPDATE ON agent, agent_run, agent_action TO rokkhok_app;
  END IF;
END $$;

-- ============================================================================
-- Append-only: a posted entry, a version, a decision or a seal is never edited or deleted (ADR-011 to 013).
-- The owner may still TRUNCATE, because the demo reset needs it. The runtime role may not.
-- ============================================================================
CREATE OR REPLACE FUNCTION core_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: correct it with a new row or a reversing entry', TG_TABLE_NAME;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['policy_version','ledger_entry','ledger_line','decision','evidence','book_fingerprint'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION core_append_only()', t || '_append_only', t);
  END LOOP;
END $$;

-- ============================================================================
-- The ledger balances, in every fund, or the transaction does not commit (ADR-012)
-- ============================================================================
ALTER TABLE ledger_line ADD CONSTRAINT ledger_line_one_side CHECK (debit_paisa >= 0 AND credit_paisa >= 0 AND (debit_paisa = 0) <> (credit_paisa = 0));
ALTER TABLE ledger_account ADD CONSTRAINT ledger_account_type CHECK (type IN ('ASSET','LIABILITY','EQUITY','INCOME','EXPENSE'));
-- No claim money moves in the books without a recorded decision behind it.
ALTER TABLE ledger_entry ADD CONSTRAINT ledger_claim_needs_decision CHECK (kind NOT IN ('CLAIM_APPROVED','CLAIM_PAID') OR decision_id IS NOT NULL);
ALTER TABLE policy_version ADD CONSTRAINT policy_version_parts CHECK (net_paisa >= 0 AND vat_paisa >= 0 AND stamp_paisa >= 0 AND fee_paisa >= 0 AND net_paisa + vat_paisa + stamp_paisa + fee_paisa = total_paisa);

-- Lines may only be added in the transaction that created the entry, so nobody can extend an old entry later.
CREATE OR REPLACE FUNCTION ledger_line_same_tx() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e record;
BEGIN
  SELECT tx_id, tenant_id INTO e FROM ledger_entry WHERE id = NEW.entry_id;
  IF NOT FOUND OR e.tx_id <> txid_current() THEN RAISE EXCEPTION 'ledger entry is already posted: post a new entry instead'; END IF;
  IF e.tenant_id <> NEW.tenant_id THEN RAISE EXCEPTION 'ledger line and entry belong to different insurers'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ledger_line_same_tx BEFORE INSERT ON ledger_line FOR EACH ROW EXECUTE FUNCTION ledger_line_same_tx();

-- Checked at commit. Fails closed: if the lines cannot be seen, the entry is refused.
CREATE OR REPLACE FUNCTION ledger_entry_balances() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n int; bad text;
BEGIN
  SELECT count(*) INTO n FROM ledger_line WHERE entry_id = NEW.id;
  IF n < 2 THEN RAISE EXCEPTION 'ledger entry % has fewer than two lines', NEW.id; END IF;
  SELECT fund INTO bad FROM ledger_line WHERE entry_id = NEW.id GROUP BY fund HAVING sum(debit_paisa) <> sum(credit_paisa) LIMIT 1;
  IF FOUND THEN RAISE EXCEPTION 'ledger entry % does not balance in fund %', NEW.id, bad; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ledger_entry_balances AFTER INSERT ON ledger_entry DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_entry_balances();

-- ============================================================================
-- What an AI agent can never do, enforced below the application (ADR-013, ADR-014)
-- ============================================================================
ALTER TABLE decision ADD CONSTRAINT decision_actor CHECK (
  (actor_type = 'PERSON' AND actor_user_id IS NOT NULL) OR (actor_type = 'RULE' AND rule_ref IS NOT NULL) OR (actor_type = 'AGENT' AND agent_code IS NOT NULL AND agent_run_id IS NOT NULL));
ALTER TABLE decision ADD CONSTRAINT decision_agent_scope CHECK (actor_type <> 'AGENT' OR kind = 'AGENT_ACTION');
ALTER TABLE decision ADD CONSTRAINT decision_person_only CHECK (kind NOT IN ('CLAIM_REJECTION','PAYMENT_RELEASE','CLAIM_APPROVAL') OR actor_type = 'PERSON');
ALTER TABLE decision ADD CONSTRAINT decision_within_limit CHECK (limit_paisa IS NULL OR amount_paisa IS NULL OR amount_paisa <= limit_paisa);
ALTER TABLE agent ADD CONSTRAINT agent_level CHECK (level BETWEEN 0 AND 3 AND max_level BETWEEN 0 AND 3 AND level <= max_level);
ALTER TABLE agent ADD CONSTRAINT agent_status CHECK (status IN ('PLANNED','ACTIVE','SUSPENDED'));
ALTER TABLE agent ADD CONSTRAINT agent_money CHECK (limit_paisa >= 0 AND daily_budget_micro_usd >= 0);
-- Acting alone (level 3) needs a named person's signature and an expiry date.
ALTER TABLE agent ADD CONSTRAINT agent_l3_signed CHECK (level < 3 OR (signed_by_user_id IS NOT NULL AND licence_expires_at IS NOT NULL));
