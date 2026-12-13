-- CreateTable
CREATE TABLE "survey_assignment" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,
    "surveyor_org_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ASSIGNED',
    "assessed_paisa" BIGINT,
    "report" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submitted_at" TIMESTAMP(3),

    CONSTRAINT "survey_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "garage_estimate" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,
    "garage_org_id" UUID NOT NULL,
    "parts_paisa" BIGINT NOT NULL,
    "labour_paisa" BIGINT NOT NULL,
    "items" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "garage_estimate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fraud_signal" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "explanation" TEXT NOT NULL,
    "detail" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "resolved_by" UUID,
    "resolution" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fraud_signal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "complaint" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "claim_id" UUID,
    "policy_id" UUID,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "level" INTEGER NOT NULL DEFAULT 1,
    "sla_due_at" TIMESTAMP(3) NOT NULL,
    "resolution" TEXT,
    "history" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMP(3),

    CONSTRAINT "complaint_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "survey_assignment_claim_id_key" ON "survey_assignment"("claim_id");

-- CreateIndex
CREATE INDEX "survey_assignment_surveyor_org_id_idx" ON "survey_assignment"("surveyor_org_id");

-- CreateIndex
CREATE UNIQUE INDEX "garage_estimate_claim_id_key" ON "garage_estimate"("claim_id");

-- CreateIndex
CREATE INDEX "garage_estimate_garage_org_id_idx" ON "garage_estimate"("garage_org_id");

-- CreateIndex
CREATE INDEX "fraud_signal_tenant_id_status_idx" ON "fraud_signal"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "fraud_signal_claim_id_idx" ON "fraud_signal"("claim_id");

-- CreateIndex
CREATE INDEX "complaint_tenant_id_status_idx" ON "complaint"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "complaint_party_id_idx" ON "complaint"("party_id");


DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['survey_assignment','garage_estimate','fraud_signal','complaint'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_bypass() OR tenant_id = app_tenant()) WITH CHECK (app_bypass() OR tenant_id = app_tenant())', t);
  END LOOP;
END $$;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rokkhok_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON survey_assignment, garage_estimate, fraud_signal, complaint TO rokkhok_app;
  END IF;
END $$;
