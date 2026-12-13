-- CreateEnum
CREATE TYPE "ClaimKind" AS ENUM ('CASHLESS', 'REIMBURSEMENT', 'MOTOR', 'DEATH');

-- CreateEnum
CREATE TYPE "ClaimStatus" AS ENUM ('INTIMATED', 'UNDER_REVIEW', 'APPROVAL_PENDING', 'APPROVED', 'REJECTED', 'PAYMENT_INSTRUCTED', 'PAID');

-- CreateTable
CREATE TABLE "pre_auth" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "member_name" TEXT NOT NULL,
    "hospital_org_id" UUID NOT NULL,
    "diagnosis" TEXT NOT NULL,
    "estimate_paisa" BIGINT NOT NULL,
    "approved_paisa" BIGINT NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "request" JSONB NOT NULL,
    "decision_note" TEXT,
    "decided_by" UUID,
    "valid_until" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pre_auth_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "claim" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "kind" "ClaimKind" NOT NULL,
    "status" "ClaimStatus" NOT NULL DEFAULT 'INTIMATED',
    "claim_no" TEXT NOT NULL,
    "claimed_paisa" BIGINT NOT NULL,
    "eligible_paisa" BIGINT NOT NULL DEFAULT 0,
    "approved_paisa" BIGINT NOT NULL DEFAULT 0,
    "hospital_org_id" UUID,
    "pre_auth_id" UUID,
    "loss_date" TIMESTAMP(3) NOT NULL,
    "diagnosis" TEXT,
    "details" JSONB NOT NULL DEFAULT '{}',
    "findings" JSONB NOT NULL DEFAULT '[]',
    "sla_due_at" TIMESTAMP(3) NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMP(3),

    CONSTRAINT "claim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "claim_line" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,
    "benefit" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "claimed_paisa" BIGINT NOT NULL,
    "eligible_paisa" BIGINT NOT NULL DEFAULT 0,
    "approved_paisa" BIGINT NOT NULL DEFAULT 0,
    "reason_code" TEXT,

    CONSTRAINT "claim_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "claim_event" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "actor_user_id" UUID,
    "note" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "claim_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_task" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,
    "level" INTEGER NOT NULL,
    "required_role" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decided_by" UUID,
    "decided_at" TIMESTAMP(3),
    "note" TEXT,

    CONSTRAINT "approval_task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "disbursement" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,
    "payee_type" TEXT NOT NULL,
    "payee_ref" TEXT NOT NULL,
    "amount_paisa" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_INSTRUCTION',
    "maker_user_id" UUID,
    "checker_user_id" UUID,
    "provider_ref" TEXT,
    "released_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "disbursement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pre_auth_tenant_id_status_idx" ON "pre_auth"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "pre_auth_hospital_org_id_idx" ON "pre_auth"("hospital_org_id");

-- CreateIndex
CREATE UNIQUE INDEX "claim_claim_no_key" ON "claim"("claim_no");

-- CreateIndex
CREATE INDEX "claim_tenant_id_status_idx" ON "claim"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "claim_policy_id_idx" ON "claim"("policy_id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_task_claim_id_level_key" ON "approval_task"("claim_id", "level");

-- CreateIndex
CREATE UNIQUE INDEX "disbursement_provider_ref_key" ON "disbursement"("provider_ref");

-- AddForeignKey
ALTER TABLE "claim_line" ADD CONSTRAINT "claim_line_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "claim"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claim_event" ADD CONSTRAINT "claim_event_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "claim"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_task" ADD CONSTRAINT "approval_task_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "claim"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disbursement" ADD CONSTRAINT "disbursement_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "claim"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pre_auth','claim','claim_line','claim_event','approval_task','disbursement'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_bypass() OR tenant_id = app_tenant()) WITH CHECK (app_bypass() OR tenant_id = app_tenant())', t);
  END LOOP;
END $$;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rokkhok_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON pre_auth, claim, claim_line, claim_event, approval_task, disbursement TO rokkhok_app;
  END IF;
END $$;
