-- CreateEnum
CREATE TYPE "PolicyStatus" AS ENUM ('UW_REFERRED', 'PAYMENT_PENDING', 'IN_FORCE', 'DECLINED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('CREATED', 'CAPTURED', 'FAILED', 'REFUNDED');

-- CreateTable
CREATE TABLE "policy" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT,
    "status" "PolicyStatus" NOT NULL DEFAULT 'PAYMENT_PENDING',
    "line" "ProductLine" NOT NULL,
    "product_version_id" UUID NOT NULL,
    "quote_id" UUID,
    "party_id" UUID NOT NULL,
    "premium_paisa" BIGINT NOT NULL,
    "input" JSONB NOT NULL,
    "insured" JSONB NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'DIRECT',
    "uw_decision" TEXT,
    "uw_reason" TEXT,
    "uw_user_id" UUID,
    "regulator_id" TEXT,
    "ecard_token" TEXT,
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "free_look_until" TIMESTAMP(3),
    "group_org_id" UUID,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "nominee" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "relation" TEXT NOT NULL,
    "share_pct" INTEGER NOT NULL,
    "dob" TEXT,
    "appointee_name" TEXT,

    CONSTRAINT "nominee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "group_member" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "member_no" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "age" INTEGER NOT NULL,
    "relation" TEXT NOT NULL DEFAULT 'EMPLOYEE',
    "ecard_token" TEXT NOT NULL,

    CONSTRAINT "group_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_ref" TEXT NOT NULL,
    "amount_paisa" BIGINT NOT NULL,
    "refunded_paisa" BIGINT NOT NULL DEFAULT 0,
    "status" "PaymentStatus" NOT NULL DEFAULT 'CREATED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "captured_at" TIMESTAMP(3),

    CONSTRAINT "payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receipt" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "regulator_sync" TEXT NOT NULL DEFAULT 'SYNCED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "receipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kyc_record" (
    "id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "tier" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kyc_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consent" (
    "id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "tenant_id" UUID,
    "purpose" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "data_categories" JSONB NOT NULL,
    "granted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "consent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_decision_log" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "capability" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "prompt_version" TEXT NOT NULL,
    "input_hash" TEXT NOT NULL,
    "output" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_decision_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "policy_number_key" ON "policy"("number");

-- CreateIndex
CREATE UNIQUE INDEX "policy_ecard_token_key" ON "policy"("ecard_token");

-- CreateIndex
CREATE INDEX "policy_tenant_id_status_idx" ON "policy"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "policy_party_id_idx" ON "policy"("party_id");

-- CreateIndex
CREATE UNIQUE INDEX "group_member_ecard_token_key" ON "group_member"("ecard_token");

-- CreateIndex
CREATE UNIQUE INDEX "group_member_policy_id_member_no_key" ON "group_member"("policy_id", "member_no");

-- CreateIndex
CREATE UNIQUE INDEX "payment_provider_ref_key" ON "payment"("provider_ref");

-- CreateIndex
CREATE UNIQUE INDEX "receipt_payment_id_key" ON "receipt"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipt_number_key" ON "receipt"("number");

-- CreateIndex
CREATE INDEX "kyc_record_party_id_idx" ON "kyc_record"("party_id");

-- CreateIndex
CREATE INDEX "consent_party_id_idx" ON "consent"("party_id");

-- AddForeignKey
ALTER TABLE "nominee" ADD CONSTRAINT "nominee_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "policy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_member" ADD CONSTRAINT "group_member_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "policy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "policy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipt" ADD CONSTRAINT "receipt_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['policy','nominee','group_member','payment','receipt'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_bypass() OR tenant_id = app_tenant()) WITH CHECK (app_bypass() OR tenant_id = app_tenant())', t);
  END LOOP;
END $$;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rokkhok_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON policy, nominee, group_member, payment, receipt, kyc_record, consent, ai_decision_log TO rokkhok_app;
  END IF;
END $$;
