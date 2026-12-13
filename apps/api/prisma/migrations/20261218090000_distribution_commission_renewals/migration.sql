-- AlterEnum
ALTER TYPE "PolicyStatus" ADD VALUE 'EXPIRED';

-- AlterTable
ALTER TABLE "policy" ADD COLUMN     "intermediary_id" UUID,
ADD COLUMN     "renewal_of_id" UUID;

-- CreateTable
CREATE TABLE "intermediary" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "licence_no" TEXT NOT NULL,
    "licence_expiry" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "intermediary_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_rule" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "line" TEXT NOT NULL,
    "intermediary_type" TEXT NOT NULL,
    "allowed" BOOLEAN NOT NULL DEFAULT true,
    "first_year_bps" INTEGER NOT NULL,
    "renewal_bps" INTEGER NOT NULL,
    "reason" TEXT,

    CONSTRAINT "commission_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_accrual" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "intermediary_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "base_paisa" BIGINT NOT NULL,
    "rate_bps" INTEGER NOT NULL,
    "amount_paisa" BIGINT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_accrual_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "renewal_notice" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "days_before" INTEGER NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "renewal_notice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "intermediary_tenant_id_type_idx" ON "intermediary"("tenant_id", "type");

-- CreateIndex
CREATE UNIQUE INDEX "intermediary_tenant_id_user_id_key" ON "intermediary"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "commission_rule_tenant_id_line_intermediary_type_key" ON "commission_rule"("tenant_id", "line", "intermediary_type");

-- CreateIndex
CREATE INDEX "commission_accrual_tenant_id_intermediary_id_idx" ON "commission_accrual"("tenant_id", "intermediary_id");

-- CreateIndex
CREATE INDEX "commission_accrual_policy_id_idx" ON "commission_accrual"("policy_id");

-- CreateIndex
CREATE UNIQUE INDEX "renewal_notice_policy_id_days_before_key" ON "renewal_notice"("policy_id", "days_before");


DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['intermediary','commission_rule','commission_accrual','renewal_notice'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_bypass() OR tenant_id = app_tenant()) WITH CHECK (app_bypass() OR tenant_id = app_tenant())', t);
  END LOOP;
END $$;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rokkhok_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON intermediary, commission_rule, commission_accrual, renewal_notice TO rokkhok_app;
  END IF;
END $$;
