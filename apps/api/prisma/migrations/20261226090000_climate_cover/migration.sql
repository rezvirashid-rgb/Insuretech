-- AlterEnum
ALTER TYPE "ProductLine" ADD VALUE 'CLIMATE';

-- CreateTable
CREATE TABLE "hazard_reading" (
    "id" UUID NOT NULL,
    "station" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "value" INTEGER NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "doubtful" BOOLEAN NOT NULL DEFAULT false,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hazard_reading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mock_hazard" (
    "id" UUID NOT NULL,
    "station" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "kind" TEXT,
    "source" TEXT,
    "value" INTEGER,
    "doubtful" BOOLEAN NOT NULL DEFAULT false,
    "from" TIMESTAMP(3) NOT NULL,
    "seq" SERIAL NOT NULL,

    CONSTRAINT "mock_hazard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "climate_cover" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "member_no" TEXT NOT NULL DEFAULT '',
    "party_id" UUID,
    "name" TEXT NOT NULL,
    "mobile" TEXT,
    "danger" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "station" TEXT NOT NULL,
    "sum_paisa" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'HELD',
    "held_until" TIMESTAMP(3) NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "wallet_provider" TEXT,
    "wallet_account" TEXT,
    "told_at" TIMESTAMP(3),

    CONSTRAINT "climate_cover_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "hazard_reading_station_at_idx" ON "hazard_reading"("station", "at");

-- CreateIndex
CREATE UNIQUE INDEX "hazard_reading_source_station_metric_kind_at_revision_key" ON "hazard_reading"("source", "station", "metric", "kind", "at", "revision");

-- CreateIndex
CREATE INDEX "mock_hazard_station_from_idx" ON "mock_hazard"("station", "from");

-- CreateIndex
CREATE INDEX "climate_cover_tenant_id_danger_area_status_idx" ON "climate_cover"("tenant_id", "danger", "area", "status");

-- CreateIndex
CREATE INDEX "climate_cover_party_id_idx" ON "climate_cover"("party_id");

-- CreateIndex
CREATE UNIQUE INDEX "climate_cover_policy_id_member_no_key" ON "climate_cover"("policy_id", "member_no");


-- ============================================================================
-- Climate cover (ADR-024)
-- ============================================================================
ALTER TABLE climate_cover ENABLE ROW LEVEL SECURITY;
ALTER TABLE climate_cover FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON climate_cover USING (app_bypass() OR tenant_id = app_tenant()) WITH CHECK (app_bypass() OR tenant_id = app_tenant());
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rokkhok_app') THEN
    GRANT SELECT, INSERT ON hazard_reading TO rokkhok_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON climate_cover, mock_hazard TO rokkhok_app;
    GRANT USAGE, SELECT ON SEQUENCE mock_hazard_seq_seq TO rokkhok_app;
  END IF;
END $$;
CREATE TRIGGER hazard_reading_append_only BEFORE UPDATE OR DELETE ON hazard_reading FOR EACH ROW EXECUTE FUNCTION core_append_only();
ALTER TABLE hazard_reading ADD CONSTRAINT hazard_reading_words CHECK (kind IN ('MEASURED','FORECAST') AND metric IN ('LEVEL','FLOODED','SHAKING') AND value >= 0);
ALTER TABLE climate_cover ADD CONSTRAINT climate_cover_ok CHECK (status IN ('HELD','ACTIVE','ENDED') AND danger IN ('FLOOD','EARTHQUAKE') AND sum_paisa > 0 AND ends_at > starts_at);
CREATE OR REPLACE FUNCTION climate_cover_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.sum_paisa, NEW.area, NEW.station, NEW.danger, NEW.policy_id, NEW.tenant_id) IS DISTINCT FROM (OLD.sum_paisa, OLD.area, OLD.station, OLD.danger, OLD.policy_id, OLD.tenant_id)
    THEN RAISE EXCEPTION 'what a family is covered for cannot be edited'; END IF;
  IF OLD.status = 'ENDED' AND NEW.status <> 'ENDED' THEN RAISE EXCEPTION 'cover that has ended cannot start again'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER climate_cover_fixed BEFORE UPDATE ON climate_cover FOR EACH ROW EXECUTE FUNCTION climate_cover_fixed();
