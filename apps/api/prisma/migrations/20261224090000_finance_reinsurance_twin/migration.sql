-- CreateTable
CREATE TABLE "dated_setting" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "version_no" INTEGER NOT NULL,
    "value" JSONB NOT NULL,
    "effective_from" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "proposed_by_user_id" UUID NOT NULL,
    "decided_by_user_id" UUID,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dated_setting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounting_period" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "month" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "figures" JSONB NOT NULL,
    "figures_hash" TEXT NOT NULL,
    "warnings" JSONB NOT NULL,
    "note" TEXT,
    "note_run_id" UUID,
    "prepared_by_user_id" UUID NOT NULL,
    "prepared_at" TIMESTAMP(3) NOT NULL,
    "closed_by_user_id" UUID,
    "closed_at" TIMESTAMP(3),
    "decision_id" UUID,
    "seal_no" INTEGER,

    CONSTRAINT "accounting_period_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_request" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "for_date" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "lines" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "bank_line_id" UUID,
    "match_entry_ids" UUID[],
    "maker_user_id" UUID NOT NULL,
    "checker_user_id" UUID,
    "decided_at" TIMESTAMP(3),
    "decision_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_statement" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "account" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "from_date" TIMESTAMP(3) NOT NULL,
    "to_date" TIMESTAMP(3) NOT NULL,
    "sha256" TEXT NOT NULL,
    "line_count" INTEGER NOT NULL,
    "imported_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_statement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_line" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "booked_at" TIMESTAMP(3) NOT NULL,
    "amount_paisa" BIGINT NOT NULL,
    "reference" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "line_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "break_code" TEXT,

    CONSTRAINT "bank_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_match" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "bank_line_id" UUID NOT NULL,
    "ledger_entry_id" UUID NOT NULL,
    "amount_paisa" BIGINT NOT NULL,
    "method" TEXT NOT NULL,
    "decided_by_user_id" UUID,
    "run_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_match_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "night_run" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "day" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "started_by_user_id" UUID,
    "steps" JSONB NOT NULL,
    "exceptions" JSONB NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "night_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ri_cession" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "gross_entry_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "claim_id" UUID,
    "treaty_id" UUID NOT NULL,
    "reinsurer" TEXT NOT NULL,
    "business_line" TEXT NOT NULL,
    "entry_date" TIMESTAMP(3) NOT NULL,
    "premium_paisa" BIGINT NOT NULL,
    "commission_paisa" BIGINT NOT NULL,
    "incurred_paisa" BIGINT NOT NULL,
    "paid_paisa" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ri_cession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reinsurer_statement" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "reinsurer" TEXT NOT NULL,
    "quarter" TEXT NOT NULL,
    "premium_paisa" BIGINT NOT NULL,
    "commission_paisa" BIGINT NOT NULL,
    "claims_paisa" BIGINT NOT NULL,
    "balance_paisa" BIGINT NOT NULL,
    "status" TEXT NOT NULL,
    "letter" TEXT,
    "letter_run_id" UUID,
    "maker_user_id" UUID NOT NULL,
    "checker_user_id" UUID,
    "settled_at" TIMESTAMP(3),
    "provider_ref" TEXT,
    "decision_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reinsurer_statement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "regulator_return" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "quarter" TEXT NOT NULL,
    "version_no" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "layout_id" UUID,
    "lines" JSONB NOT NULL,
    "hash" TEXT NOT NULL,
    "notes" TEXT,
    "notes_run_id" UUID,
    "prepared_by_user_id" UUID NOT NULL,
    "prepared_at" TIMESTAMP(3) NOT NULL,
    "signed_by_user_id" UUID,
    "signed_at" TIMESTAMP(3),
    "filed_by_user_id" UUID,
    "filed_at" TIMESTAMP(3),
    "seal_no" INTEGER,

    CONSTRAINT "regulator_return_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_replay" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "product_version_id" UUID NOT NULL,
    "live_version_id" UUID,
    "definition_hash" TEXT NOT NULL,
    "report" JSONB NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_replay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simulation" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "scenario" TEXT NOT NULL,
    "seed" INTEGER NOT NULL,
    "params" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "label" TEXT NOT NULL DEFAULT 'INVENTED_DATA_NOT_FOR_PRICING',
    "result" JSONB,
    "error" TEXT,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "simulation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_finding" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "subject_key" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "detail" JSONB NOT NULL,
    "explanation" TEXT,
    "run_id" UUID,
    "first_seen_at" TIMESTAMP(3) NOT NULL,
    "last_seen_at" TIMESTAMP(3) NOT NULL,
    "resolved_at" TIMESTAMP(3),

    CONSTRAINT "compliance_finding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "challenge" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "original_run_id" UUID NOT NULL,
    "agent_code" TEXT NOT NULL,
    "challenger_run_id" UUID,
    "verdict" TEXT NOT NULL,
    "detail" JSONB NOT NULL,
    "reviewed_by_user_id" UUID,
    "reviewed_at" TIMESTAMP(3),
    "review_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "challenge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "dated_setting_tenant_id_key_version_no_key" ON "dated_setting"("tenant_id", "key", "version_no");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_period_tenant_id_month_key" ON "accounting_period"("tenant_id", "month");

-- CreateIndex
CREATE INDEX "journal_request_tenant_id_status_idx" ON "journal_request"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "bank_statement_tenant_id_sha256_key" ON "bank_statement"("tenant_id", "sha256");

-- CreateIndex
CREATE INDEX "bank_line_tenant_id_status_idx" ON "bank_line"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "bank_line_tenant_id_line_key_key" ON "bank_line"("tenant_id", "line_key");

-- CreateIndex
CREATE UNIQUE INDEX "bank_match_ledger_entry_id_key" ON "bank_match"("ledger_entry_id");

-- CreateIndex
CREATE INDEX "bank_match_bank_line_id_idx" ON "bank_match"("bank_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "night_run_tenant_id_day_key" ON "night_run"("tenant_id", "day");

-- CreateIndex
CREATE INDEX "ri_cession_tenant_id_entry_date_idx" ON "ri_cession"("tenant_id", "entry_date");

-- CreateIndex
CREATE INDEX "ri_cession_policy_id_idx" ON "ri_cession"("policy_id");

-- CreateIndex
CREATE UNIQUE INDEX "ri_cession_gross_entry_id_reinsurer_key" ON "ri_cession"("gross_entry_id", "reinsurer");

-- CreateIndex
CREATE UNIQUE INDEX "reinsurer_statement_provider_ref_key" ON "reinsurer_statement"("provider_ref");

-- CreateIndex
CREATE UNIQUE INDEX "reinsurer_statement_tenant_id_reinsurer_quarter_key" ON "reinsurer_statement"("tenant_id", "reinsurer", "quarter");

-- CreateIndex
CREATE UNIQUE INDEX "regulator_return_tenant_id_quarter_version_no_key" ON "regulator_return"("tenant_id", "quarter", "version_no");

-- CreateIndex
CREATE INDEX "product_replay_product_version_id_idx" ON "product_replay"("product_version_id");

-- CreateIndex
CREATE INDEX "simulation_tenant_id_created_at_idx" ON "simulation"("tenant_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "compliance_finding_tenant_id_code_subject_key_key" ON "compliance_finding"("tenant_id", "code", "subject_key");

-- CreateIndex
CREATE UNIQUE INDEX "challenge_original_run_id_key" ON "challenge"("original_run_id");

-- CreateIndex
CREATE INDEX "challenge_tenant_id_verdict_idx" ON "challenge"("tenant_id", "verdict");

-- AddForeignKey
ALTER TABLE "bank_line" ADD CONSTRAINT "bank_line_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "bank_statement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_match" ADD CONSTRAINT "bank_match_bank_line_id_fkey" FOREIGN KEY ("bank_line_id") REFERENCES "bank_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================
-- Tenant isolation and runtime grants (ADR-002)
-- ============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['dated_setting','accounting_period','journal_request','bank_statement','bank_line','bank_match','night_run','ri_cession','reinsurer_statement','regulator_return','product_replay','simulation','compliance_finding','challenge'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_bypass() OR tenant_id = app_tenant()) WITH CHECK (app_bypass() OR tenant_id = app_tenant())', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rokkhok_app') THEN
      EXECUTE format('GRANT SELECT, INSERT ON %I TO rokkhok_app', t);
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON %I FROM rokkhok_app', t);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rokkhok_app') THEN
    GRANT UPDATE ON dated_setting, accounting_period, journal_request, bank_line, night_run, reinsurer_statement, regulator_return, simulation, compliance_finding, challenge TO rokkhok_app;
  END IF;
END $$;

-- New accounts for insurers that already exist. New insurers get them from the seed.
INSERT INTO ledger_account (id, tenant_id, code, name, name_bn, type)
  SELECT gen_random_uuid(), t.id, a.code, a.name, a.name_bn, a.type FROM tenant t CROSS JOIN (VALUES
    ('1200', 'Commission paid for cover still to come', 'ভবিষ্যৎ কভারের জন্য বিলম্বিত কমিশন', 'ASSET'),
    ('1300', 'Reinsurers’ share of unearned premium', 'অনর্জিত প্রিমিয়ামে পুনর্বিমাকারীর অংশ', 'ASSET'),
    ('1310', 'Reinsurers’ share of open claims', 'চলমান দাবিতে পুনর্বিমাকারীর অংশ', 'ASSET'),
    ('1315', 'Reinsurers’ share of claims not yet reported', 'অজানা দাবিতে পুনর্বিমাকারীর অংশ', 'ASSET'),
    ('1320', 'Due from reinsurers for claims we paid', 'পরিশোধিত দাবির জন্য পুনর্বিমাকারীর কাছে পাওনা', 'ASSET'),
    ('2330', 'Reserve for claims not yet reported', 'এখনো না জানানো দাবির সঞ্চিতি', 'LIABILITY'),
    ('2400', 'Unearned premium', 'অনর্জিত প্রিমিয়াম', 'LIABILITY'),
    ('2410', 'Reinsurance commission for cover still to come', 'বিলম্বিত পুনর্বিমা কমিশন', 'LIABILITY'),
    ('2500', 'Premium payable to reinsurers', 'পুনর্বিমাকারীকে প্রদেয় প্রিমিয়াম', 'LIABILITY'),
    ('2600', 'Costs not yet paid', 'অপরিশোধিত ব্যয়', 'LIABILITY'),
    ('2900', 'Bank items still being checked', 'যাচাই চলছে এমন ব্যাংক লেনদেন', 'LIABILITY'),
    ('3000', 'Share capital', 'শেয়ার মূলধন', 'EQUITY'),
    ('3900', 'Result kept from earlier years', 'পূর্ববর্তী বছরের সঞ্চিত ফলাফল', 'EQUITY'),
    ('4010', 'Change in unearned premium', 'অনর্জিত প্রিমিয়ামের পরিবর্তন', 'INCOME'),
    ('4100', 'Premium passed to reinsurers', 'পুনর্বিমাকারীকে দেওয়া প্রিমিয়াম', 'INCOME'),
    ('4110', 'Change in reinsurers’ share of unearned premium', 'অনর্জিত প্রিমিয়ামে পুনর্বিমা অংশের পরিবর্তন', 'INCOME'),
    ('4200', 'Commission from reinsurers', 'পুনর্বিমাকারীর কমিশন', 'INCOME'),
    ('4210', 'Change in deferred reinsurance commission', 'বিলম্বিত পুনর্বিমা কমিশনের পরিবর্তন', 'INCOME'),
    ('5010', 'Change in claims not yet reported', 'অজানা দাবির পরিবর্তন', 'EXPENSE'),
    ('5110', 'Change in deferred commission', 'বিলম্বিত কমিশনের পরিবর্তন', 'EXPENSE'),
    ('5200', 'Reinsurers’ share of claims', 'দাবিতে পুনর্বিমাকারীর অংশ', 'EXPENSE'),
    ('5210', 'Change in reinsurers’ share of claims not yet reported', 'অজানা দাবিতে পুনর্বিমা অংশের পরিবর্তন', 'EXPENSE'),
    ('5300', 'Bank and wallet charges', 'ব্যাংক ও ওয়ালেট চার্জ', 'EXPENSE'),
    ('5310', 'Salaries', 'বেতন', 'EXPENSE'),
    ('5320', 'Rent and office', 'ভাড়া ও অফিস', 'EXPENSE'),
    ('5390', 'Other running costs', 'অন্যান্য পরিচালন ব্যয়', 'EXPENSE')
  ) AS a(code, name, name_bn, type)
  WHERE EXISTS (SELECT 1 FROM ledger_account x WHERE x.tenant_id = t.id)
  ON CONFLICT DO NOTHING;

-- ============================================================================
-- A closed month is closed (ADR-019)
-- ============================================================================
ALTER TABLE accounting_period ADD CONSTRAINT period_month CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
ALTER TABLE accounting_period ADD CONSTRAINT period_status CHECK (status IN ('PREPARED','CLOSED'));
ALTER TABLE accounting_period ADD CONSTRAINT period_two_people CHECK (closed_by_user_id IS NULL OR closed_by_user_id <> prepared_by_user_id);
ALTER TABLE accounting_period ADD CONSTRAINT period_closed_signed CHECK (status <> 'CLOSED' OR (closed_by_user_id IS NOT NULL AND closed_at IS NOT NULL AND decision_id IS NOT NULL));

-- Refuses any entry dated in a closed month, or before one. Months are Dhaka months (UTC+6).
CREATE OR REPLACE FUNCTION ledger_month_open() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last_closed text;
BEGIN
  SELECT max(month) INTO last_closed FROM accounting_period WHERE tenant_id = NEW.tenant_id AND status = 'CLOSED';
  IF last_closed IS NOT NULL AND to_char(NEW.entry_date + interval '6 hours', 'YYYY-MM') <= last_closed THEN
    RAISE EXCEPTION 'the books are closed up to %: post into the next open month', last_closed;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ledger_month_open BEFORE INSERT ON ledger_entry FOR EACH ROW EXECUTE FUNCTION ledger_month_open();

-- A row that reached a final status never changes again. The final statuses are the trigger's arguments.
CREATE OR REPLACE FUNCTION final_row() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '% rows are never deleted', TG_TABLE_NAME; END IF;
  IF OLD.status = ANY (TG_ARGV) THEN RAISE EXCEPTION 'this % is % and can no longer change', TG_TABLE_NAME, OLD.status; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER accounting_period_final BEFORE UPDATE OR DELETE ON accounting_period FOR EACH ROW EXECUTE FUNCTION final_row('CLOSED');
CREATE TRIGGER journal_request_final BEFORE UPDATE OR DELETE ON journal_request FOR EACH ROW EXECUTE FUNCTION final_row('POSTED','REFUSED');
CREATE TRIGGER reinsurer_statement_final BEFORE UPDATE OR DELETE ON reinsurer_statement FOR EACH ROW EXECUTE FUNCTION final_row('SETTLED');
CREATE TRIGGER regulator_return_final BEFORE UPDATE OR DELETE ON regulator_return FOR EACH ROW EXECUTE FUNCTION final_row('FILED');

-- ============================================================================
-- Settings, journals, statements and returns need two different people
-- ============================================================================
ALTER TABLE dated_setting ADD CONSTRAINT setting_status CHECK (status IN ('PROPOSED','APPROVED','REFUSED'));
ALTER TABLE dated_setting ADD CONSTRAINT setting_two_people CHECK (decided_by_user_id IS NULL OR decided_by_user_id <> proposed_by_user_id);
ALTER TABLE dated_setting ADD CONSTRAINT setting_signed CHECK (status = 'PROPOSED' OR decided_by_user_id IS NOT NULL);
CREATE UNIQUE INDEX setting_one_proposed ON dated_setting (tenant_id, key) WHERE status = 'PROPOSED';
CREATE OR REPLACE FUNCTION setting_value_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status <> 'PROPOSED' OR (NEW.value, NEW.key, NEW.effective_from, NEW.proposed_by_user_id, NEW.tenant_id) IS DISTINCT FROM (OLD.value, OLD.key, OLD.effective_from, OLD.proposed_by_user_id, OLD.tenant_id)
    THEN RAISE EXCEPTION 'a setting cannot be edited: propose a new version'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER setting_value_fixed BEFORE UPDATE OR DELETE ON dated_setting FOR EACH ROW EXECUTE FUNCTION setting_value_fixed();

ALTER TABLE journal_request ADD CONSTRAINT journal_status CHECK (status IN ('PROPOSED','POSTED','REFUSED'));
ALTER TABLE journal_request ADD CONSTRAINT journal_two_people CHECK (checker_user_id IS NULL OR checker_user_id <> maker_user_id);
ALTER TABLE journal_request ADD CONSTRAINT journal_signed CHECK (status = 'PROPOSED' OR (checker_user_id IS NOT NULL AND decision_id IS NOT NULL));

ALTER TABLE reinsurer_statement ADD CONSTRAINT ri_statement_status CHECK (status IN ('DRAFT','SETTLED'));
ALTER TABLE reinsurer_statement ADD CONSTRAINT ri_statement_two_people CHECK (checker_user_id IS NULL OR checker_user_id <> maker_user_id);
ALTER TABLE reinsurer_statement ADD CONSTRAINT ri_statement_signed CHECK (status <> 'SETTLED' OR (checker_user_id IS NOT NULL AND decision_id IS NOT NULL AND settled_at IS NOT NULL));
ALTER TABLE reinsurer_statement ADD CONSTRAINT ri_statement_adds_up CHECK (balance_paisa = premium_paisa - commission_paisa - claims_paisa);

ALTER TABLE regulator_return ADD CONSTRAINT return_status CHECK (status IN ('DRAFT','SIGNED','FILED'));
ALTER TABLE regulator_return ADD CONSTRAINT return_signed CHECK (status = 'DRAFT' OR (signed_by_user_id IS NOT NULL AND signed_at IS NOT NULL));
ALTER TABLE regulator_return ADD CONSTRAINT return_filed CHECK (status <> 'FILED' OR (filed_by_user_id IS NOT NULL AND filed_by_user_id <> signed_by_user_id AND filed_at IS NOT NULL AND seal_no IS NOT NULL));
CREATE OR REPLACE FUNCTION return_figures_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.lines, NEW.hash, NEW.quarter, NEW.version_no) IS DISTINCT FROM (OLD.lines, OLD.hash, OLD.quarter, OLD.version_no) THEN RAISE EXCEPTION 'the figures of a return cannot be edited: prepare a new version'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER return_figures_fixed BEFORE UPDATE ON regulator_return FOR EACH ROW EXECUTE FUNCTION return_figures_fixed();

-- ============================================================================
-- Bank lines, cessions, replays and simulations
-- ============================================================================
ALTER TABLE bank_line ADD CONSTRAINT bank_line_status CHECK (status IN ('OPEN','MATCHED','RETURNED','EXPLAINED'));
ALTER TABLE bank_line ADD CONSTRAINT bank_line_amount CHECK (amount_paisa <> 0);
CREATE OR REPLACE FUNCTION bank_line_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.amount_paisa, NEW.booked_at, NEW.reference, NEW.description, NEW.line_key, NEW.tenant_id) IS DISTINCT FROM (OLD.amount_paisa, OLD.booked_at, OLD.reference, OLD.description, OLD.line_key, OLD.tenant_id) THEN RAISE EXCEPTION 'what the bank reported cannot be edited'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bank_line_fixed BEFORE UPDATE ON bank_line FOR EACH ROW EXECUTE FUNCTION bank_line_fixed();
ALTER TABLE bank_match ADD CONSTRAINT bank_match_method CHECK (method = 'REFERENCE' OR (method = 'PERSON' AND decided_by_user_id IS NOT NULL));
-- Checked at commit: the entries matched to a bank line add up to that line exactly.
CREATE OR REPLACE FUNCTION bank_match_adds_up() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE want bigint; got bigint;
BEGIN
  SELECT amount_paisa INTO want FROM bank_line WHERE id = NEW.bank_line_id;
  SELECT sum(amount_paisa) INTO got FROM bank_match WHERE bank_line_id = NEW.bank_line_id;
  IF want IS NULL OR got <> want THEN RAISE EXCEPTION 'bank match does not add up: line %, entries %', want, got; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER bank_match_adds_up AFTER INSERT ON bank_match DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank_match_adds_up();
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bank_statement','bank_match','ri_cession','product_replay'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION core_append_only()', t || '_append_only', t);
  END LOOP;
END $$;
ALTER TABLE simulation ADD CONSTRAINT simulation_label CHECK (label = 'INVENTED_DATA_NOT_FOR_PRICING');
ALTER TABLE simulation ADD CONSTRAINT simulation_status CHECK (status IN ('RUNNING','DONE','FAILED'));
ALTER TABLE challenge ADD CONSTRAINT challenge_verdict CHECK (verdict IN ('AGREE','DISAGREE','CANNOT_CHECK'));

-- ============================================================================
-- Only a person closes a month, posts a journal, changes a setting or signs a return (ADR-013)
-- ============================================================================
ALTER TABLE decision DROP CONSTRAINT decision_person_only;
ALTER TABLE decision ADD CONSTRAINT decision_person_only CHECK (kind NOT IN ('CLAIM_REJECTION','PAYMENT_RELEASE','CLAIM_APPROVAL','MONTH_CLOSE','JOURNAL','SETTING_CHANGE','RETURN_SIGNED','RETURN_FILED') OR actor_type = 'PERSON');
ALTER TABLE ledger_entry DROP CONSTRAINT ledger_claim_needs_decision;
ALTER TABLE ledger_entry ADD CONSTRAINT ledger_claim_needs_decision CHECK (kind NOT IN ('CLAIM_APPROVED','CLAIM_PAID','RESERVE_CHANGED','REFUND_PAID','PREMIUM_WRITTEN_OFF','ENDORSEMENT_CREDIT','MONTH_END_PREMIUM','MONTH_END_COMMISSION','MONTH_END_UNREPORTED','MONTH_END_REINSURANCE','YEAR_END','JOURNAL','RI_SETTLED') OR decision_id IS NOT NULL);
