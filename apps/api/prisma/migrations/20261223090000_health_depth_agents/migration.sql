-- AlterEnum
ALTER TYPE "ClaimStatus" ADD VALUE 'WITHDRAWN';

-- AlterEnum
ALTER TYPE "PolicyStatus" ADD VALUE 'LAPSED';

-- AlterTable
ALTER TABLE "approval_task" ADD COLUMN     "limit_paisa" BIGINT;

-- AlterTable
ALTER TABLE "claim" ADD COLUMN     "member_id" UUID;

-- AlterTable
ALTER TABLE "group_member" ADD COLUMN     "charged_to_end" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "joined_at" TIMESTAMP(3),
ADD COLUMN     "left_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "payment" ADD COLUMN     "obligation_id" UUID;

-- AlterTable
ALTER TABLE "policy" ADD COLUMN     "payment_frequency" TEXT NOT NULL DEFAULT 'ANNUAL';

-- AlterTable
ALTER TABLE "pre_auth" ADD COLUMN     "claim_id" UUID,
ADD COLUMN     "member_id" UUID;

-- AlterTable
ALTER TABLE "survey_assignment" ADD COLUMN     "visit_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "obligation" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "endorsement_id" UUID,
    "kind" TEXT NOT NULL,
    "seq" INTEGER NOT NULL DEFAULT 1,
    "due_at" TIMESTAMP(3) NOT NULL,
    "net_paisa" BIGINT NOT NULL,
    "vat_paisa" BIGINT NOT NULL,
    "stamp_paisa" BIGINT NOT NULL,
    "fee_paisa" BIGINT NOT NULL,
    "total_paisa" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DUE',
    "paid_at" TIMESTAMP(3),
    "maker_user_id" UUID,
    "checker_user_id" UUID,
    "provider_ref" TEXT,
    "last_notice" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "obligation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "endorsement" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "previous_paisa" BIGINT NOT NULL,
    "annual_paisa" BIGINT NOT NULL,
    "net_paisa" BIGINT NOT NULL,
    "vat_paisa" BIGINT NOT NULL,
    "stamp_paisa" BIGINT NOT NULL,
    "fee_paisa" BIGINT NOT NULL,
    "delta_paisa" BIGINT NOT NULL,
    "uw_reason" TEXT,
    "valid_until" TIMESTAMP(3) NOT NULL,
    "applied_at" TIMESTAMP(3),
    "decision_id" UUID,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "endorsement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "claim_reserve" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,
    "change_paisa" BIGINT NOT NULL,
    "after_paisa" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "decision_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "claim_reserve_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "authority_matrix" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "scope" TEXT NOT NULL,
    "version_no" INTEGER NOT NULL,
    "bands" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "proposed_by_user_id" UUID NOT NULL,
    "decided_by_user_id" UUID,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "authority_matrix_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "capture" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "nonce" TEXT NOT NULL,
    "public_key" JSONB NOT NULL,
    "device_id" TEXT NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "sealed_at" TIMESTAMP(3),
    "captured_at" TIMESTAMP(3),
    "sha256" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "image" BYTEA,
    "claim_id" UUID,

    CONSTRAINT "capture_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admission" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "member_id" UUID,
    "member_name" TEXT NOT NULL,
    "hospital_org_id" UUID NOT NULL,
    "external_ref" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "admitted_at" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL,
    "claim_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversation" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "agent_code" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "subject_type" TEXT,
    "subject_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversation_message" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "author" TEXT NOT NULL,
    "author_user_id" UUID,
    "run_id" UUID,
    "text" TEXT NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversation_message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "letter" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,
    "audience" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "body_bn" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "agent_action_id" UUID,
    "sent_by_user_id" UUID,
    "sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "letter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tariff_item" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "provider_org_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_bn" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "max_paisa" BIGINT NOT NULL,

    CONSTRAINT "tariff_item_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "obligation_tenant_id_status_due_at_idx" ON "obligation"("tenant_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "obligation_policy_id_idx" ON "obligation"("policy_id");

-- CreateIndex
CREATE INDEX "endorsement_tenant_id_status_idx" ON "endorsement"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "endorsement_policy_id_idx" ON "endorsement"("policy_id");

-- CreateIndex
CREATE INDEX "claim_reserve_tenant_id_claim_id_idx" ON "claim_reserve"("tenant_id", "claim_id");

-- CreateIndex
CREATE UNIQUE INDEX "authority_matrix_tenant_id_scope_version_no_key" ON "authority_matrix"("tenant_id", "scope", "version_no");

-- CreateIndex
CREATE INDEX "capture_tenant_id_claim_id_idx" ON "capture"("tenant_id", "claim_id");

-- CreateIndex
CREATE INDEX "admission_tenant_id_status_idx" ON "admission"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "admission_hospital_org_id_external_ref_key" ON "admission"("hospital_org_id", "external_ref");

-- CreateIndex
CREATE INDEX "conversation_tenant_id_status_idx" ON "conversation"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "conversation_user_id_idx" ON "conversation"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "conversation_message_conversation_id_seq_key" ON "conversation_message"("conversation_id", "seq");

-- CreateIndex
CREATE INDEX "letter_tenant_id_claim_id_idx" ON "letter"("tenant_id", "claim_id");

-- CreateIndex
CREATE UNIQUE INDEX "tariff_item_tenant_id_provider_org_id_code_key" ON "tariff_item"("tenant_id", "provider_org_id", "code");

-- AddForeignKey
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ============================================================================
-- Tenant isolation and runtime grants (ADR-002). Rows are never deleted by the application.
-- ============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['obligation','endorsement','claim_reserve','authority_matrix','capture','admission','conversation','conversation_message','letter','tariff_item'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_bypass() OR tenant_id = app_tenant()) WITH CHECK (app_bypass() OR tenant_id = app_tenant())', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rokkhok_app') THEN
      EXECUTE format('GRANT SELECT, INSERT ON %I TO rokkhok_app', t);
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON %I FROM rokkhok_app', t);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rokkhok_app') THEN
    GRANT UPDATE ON obligation, endorsement, authority_matrix, capture, admission, conversation, letter TO rokkhok_app;
  END IF;
END $$;

-- ============================================================================
-- Obligations (ADR-015): the parts add up, one payment settles one obligation, refunds need two people
-- ============================================================================
ALTER TABLE obligation ADD CONSTRAINT obligation_kind CHECK (kind IN ('PREMIUM','ENDORSEMENT','REFUND'));
ALTER TABLE obligation ADD CONSTRAINT obligation_status CHECK (status IN ('DUE','PAID','CANCELLED') OR (kind = 'REFUND' AND status = 'PENDING_RELEASE'));
ALTER TABLE obligation ADD CONSTRAINT obligation_parts CHECK (net_paisa >= 0 AND vat_paisa >= 0 AND stamp_paisa >= 0 AND fee_paisa >= 0 AND net_paisa + vat_paisa + stamp_paisa + fee_paisa = total_paisa);
ALTER TABLE obligation ADD CONSTRAINT obligation_refund_two_people CHECK (kind <> 'REFUND' OR status <> 'PAID' OR (maker_user_id IS NOT NULL AND checker_user_id IS NOT NULL AND maker_user_id <> checker_user_id));
CREATE UNIQUE INDEX obligation_instalment_once ON obligation (policy_id, seq) WHERE kind = 'PREMIUM';
CREATE UNIQUE INDEX payment_settles_once ON payment (obligation_id) WHERE obligation_id IS NOT NULL AND status = 'CAPTURED';
ALTER TABLE policy ADD CONSTRAINT policy_payment_frequency CHECK (payment_frequency IN ('SINGLE','ANNUAL','SEMI_ANNUAL','QUARTERLY','MONTHLY'));

-- One open change per policy, so two offers can never both be paid.
ALTER TABLE endorsement ADD CONSTRAINT endorsement_status CHECK (status IN ('REFERRED','PENDING_PAYMENT','APPLIED','DECLINED','EXPIRED'));
CREATE UNIQUE INDEX endorsement_one_open ON endorsement (policy_id) WHERE status IN ('REFERRED','PENDING_PAYMENT');

-- ============================================================================
-- Case reserves (ADR-016): append-only, and never below zero
-- ============================================================================
CREATE TRIGGER claim_reserve_append_only BEFORE UPDATE OR DELETE ON claim_reserve FOR EACH ROW EXECUTE FUNCTION core_append_only();
ALTER TABLE claim_reserve ADD CONSTRAINT claim_reserve_positive CHECK (after_paisa >= 0 AND change_paisa <> 0);
ALTER TABLE ledger_entry DROP CONSTRAINT ledger_claim_needs_decision;
ALTER TABLE ledger_entry ADD CONSTRAINT ledger_claim_needs_decision CHECK (kind NOT IN ('CLAIM_APPROVED','CLAIM_PAID','RESERVE_CHANGED','REFUND_PAID','PREMIUM_WRITTEN_OFF','ENDORSEMENT_CREDIT') OR decision_id IS NOT NULL);

-- ============================================================================
-- Authority limits (ADR-016): one active version per insurer and scope, and nobody approves their own proposal
-- ============================================================================
ALTER TABLE authority_matrix ADD CONSTRAINT authority_scope CHECK (scope IN ('CLAIM','PREAUTH'));
ALTER TABLE authority_matrix ADD CONSTRAINT authority_status CHECK (status IN ('PROPOSED','ACTIVE','RETIRED','REJECTED'));
ALTER TABLE authority_matrix ADD CONSTRAINT authority_two_people CHECK (decided_by_user_id IS NULL OR decided_by_user_id <> proposed_by_user_id);
ALTER TABLE authority_matrix ADD CONSTRAINT authority_active_signed CHECK (status NOT IN ('ACTIVE','RETIRED') OR decided_by_user_id IS NOT NULL);
CREATE UNIQUE INDEX authority_one_active ON authority_matrix (tenant_id, scope) WHERE status = 'ACTIVE';
CREATE UNIQUE INDEX authority_one_proposed ON authority_matrix (tenant_id, scope) WHERE status = 'PROPOSED';
-- The limits of a version are fixed when it is proposed: what was approved is exactly what applies.
CREATE OR REPLACE FUNCTION authority_bands_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.bands IS DISTINCT FROM OLD.bands OR NEW.proposed_by_user_id <> OLD.proposed_by_user_id OR NEW.tenant_id <> OLD.tenant_id THEN RAISE EXCEPTION 'authority limits cannot be edited: propose a new version'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER authority_bands_fixed BEFORE UPDATE ON authority_matrix FOR EACH ROW EXECUTE FUNCTION authority_bands_fixed();

-- ============================================================================
-- Signed photos (ADR-018): a sealed photo is final. Only linking it to one claim is still allowed.
-- ============================================================================
CREATE UNIQUE INDEX capture_nonce ON capture (nonce);
CREATE OR REPLACE FUNCTION capture_sealed_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.sealed_at IS NOT NULL AND (NEW.sealed_at, NEW.sha256, NEW.captured_at, NEW.lat, NEW.lng, NEW.image, NEW.user_id, NEW.policy_id) IS DISTINCT FROM (OLD.sealed_at, OLD.sha256, OLD.captured_at, OLD.lat, OLD.lng, OLD.image, OLD.user_id, OLD.policy_id) THEN RAISE EXCEPTION 'a sealed photo cannot be changed'; END IF;
  IF OLD.claim_id IS NOT NULL AND NEW.claim_id IS DISTINCT FROM OLD.claim_id THEN RAISE EXCEPTION 'this photo already belongs to a claim'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER capture_sealed_once BEFORE UPDATE ON capture FOR EACH ROW EXECUTE FUNCTION capture_sealed_once();

ALTER TABLE admission ADD CONSTRAINT admission_status CHECK (status IN ('CLAIM_OPENED','WAITING_PERSON','CLOSED'));
ALTER TABLE conversation ADD CONSTRAINT conversation_status CHECK (status IN ('OPEN','WAITING_PERSON','ANSWERED'));
ALTER TABLE conversation_message ADD CONSTRAINT conversation_author CHECK ((author = 'AGENT' AND run_id IS NOT NULL) OR (author IN ('USER','PERSON') AND author_user_id IS NOT NULL));
CREATE TRIGGER conversation_message_append_only BEFORE UPDATE OR DELETE ON conversation_message FOR EACH ROW EXECUTE FUNCTION core_append_only();
-- A letter leaves the building only with a person's name on it.
ALTER TABLE letter ADD CONSTRAINT letter_sent_by_person CHECK (status IN ('DRAFT','SENT','DISCARDED') AND (status <> 'SENT' OR (sent_by_user_id IS NOT NULL AND sent_at IS NOT NULL)));

-- ============================================================================
-- Existing data: every issued policy that was paid in full gets its one settled obligation
-- ============================================================================
INSERT INTO obligation (id, tenant_id, policy_id, kind, seq, due_at, net_paisa, vat_paisa, stamp_paisa, fee_paisa, total_paisa, status, paid_at)
  SELECT gen_random_uuid(), p.tenant_id, p.policy_id, 'PREMIUM', 1, coalesce(p.captured_at, p.created_at), v.net_paisa, v.vat_paisa, v.stamp_paisa, v.fee_paisa, v.total_paisa, 'PAID', p.captured_at
  FROM payment p JOIN policy_version v ON v.policy_id = p.policy_id AND v.version_no = 1 AND v.total_paisa = p.amount_paisa
  WHERE p.status = 'CAPTURED' AND NOT EXISTS (SELECT 1 FROM payment q WHERE q.policy_id = p.policy_id AND q.status = 'CAPTURED' AND q.created_at < p.created_at);
UPDATE payment SET obligation_id = o.id FROM obligation o WHERE o.policy_id = payment.policy_id AND o.kind = 'PREMIUM' AND payment.status = 'CAPTURED' AND payment.obligation_id IS NULL;
