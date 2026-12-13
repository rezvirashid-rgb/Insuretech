-- CreateEnum
CREATE TYPE "ProductLine" AS ENUM ('HEALTH', 'MOTOR', 'LIFE');

-- CreateEnum
CREATE TYPE "ProductVersionStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED', 'LIVE', 'SUSPENDED', 'RETIRED', 'REJECTED');

-- CreateTable
CREATE TABLE "product" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "line" "ProductLine" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_version" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "status" "ProductVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "base_version_id" UUID,
    "overrides" JSONB,
    "definition" JSONB NOT NULL,
    "change_note" TEXT,
    "regulatory_approval_ref" TEXT,
    "maker_user_id" UUID NOT NULL,
    "submitted_by_user_id" UUID,
    "checker_user_id" UUID,
    "review_note" TEXT,
    "effective_from" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_test_case" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "product_version_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "expect" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_test_case_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quote" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "product_version_id" UUID NOT NULL,
    "line" "ProductLine" NOT NULL,
    "input" JSONB NOT NULL,
    "result" JSONB NOT NULL,
    "total_paisa" BIGINT,
    "party_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "product_tenant_id_code_key" ON "product"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "product_version_tenant_id_status_idx" ON "product_version"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "product_version_product_id_version_no_key" ON "product_version"("product_id", "version_no");

-- CreateIndex
CREATE INDEX "quote_tenant_id_created_at_idx" ON "quote"("tenant_id", "created_at");

-- AddForeignKey
ALTER TABLE "product" ADD CONSTRAINT "product_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_version" ADD CONSTRAINT "product_version_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_test_case" ADD CONSTRAINT "product_test_case_product_version_id_fkey" FOREIGN KEY ("product_version_id") REFERENCES "product_version"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Row-level security: products, versions, tests and quotes are strictly tenant-owned.
-- Cross-tenant catalog reads (comparison) run through the audited system bypass.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['product','product_version','product_test_case','quote'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_bypass() OR tenant_id = app_tenant()) WITH CHECK (app_bypass() OR tenant_id = app_tenant())', t);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rokkhok_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON product, product_version, product_test_case, quote TO rokkhok_app;
  END IF;
END $$;
