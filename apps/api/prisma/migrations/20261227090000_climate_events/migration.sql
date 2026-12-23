ALTER TYPE "ClaimKind" ADD VALUE 'PARAMETRIC';

CREATE TABLE "climate_event" (
    "id" UUID NOT NULL, "tenant_id" UUID NOT NULL, "product_version_id" UUID NOT NULL, "danger" TEXT NOT NULL, "area" TEXT NOT NULL, "station" TEXT NOT NULL,
    "no" INTEGER NOT NULL, "status" TEXT NOT NULL DEFAULT 'PROPOSED', "reached" JSONB NOT NULL DEFAULT '{}', "opened_at" TIMESTAMP(3) NOT NULL,
    "confirmed_by_user_id" UUID, "confirmed_at" TIMESTAMP(3), "signed_by_user_id" UUID, "signed_at" TIMESTAMP(3), "decision_id" UUID,
    CONSTRAINT "climate_event_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "climate_event_ok" CHECK (status IN ('PROPOSED','CONFIRMED','SIGNED') AND danger IN ('FLOOD','EARTHQUAKE')
      AND (status <> 'SIGNED' OR (confirmed_by_user_id IS NOT NULL AND signed_by_user_id IS NOT NULL AND decision_id IS NOT NULL AND signed_by_user_id <> confirmed_by_user_id)))
);
CREATE UNIQUE INDEX "climate_event_tenant_id_no_key" ON "climate_event"("tenant_id", "no");

CREATE TABLE "climate_payment" (
    "id" UUID NOT NULL, "tenant_id" UUID NOT NULL, "event_id" UUID NOT NULL, "cover_id" UUID NOT NULL, "stage" TEXT NOT NULL, "claim_id" UUID NOT NULL,
    "disbursement_id" UUID NOT NULL, "amount_paisa" BIGINT NOT NULL, "automatic" BOOLEAN NOT NULL DEFAULT false, "plan_id" UUID, "created_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "climate_payment_pkey" PRIMARY KEY ("id")
);
-- One payment per family and stage, whatever happens in the code above.
CREATE UNIQUE INDEX "climate_payment_cover_id_stage_key" ON "climate_payment"("cover_id", "stage");
CREATE INDEX "climate_payment_event_id_idx" ON "climate_payment"("event_id");
CREATE INDEX "climate_payment_tenant_id_created_at_idx" ON "climate_payment"("tenant_id", "created_at");

CREATE TABLE "climate_stop" (
    "id" UUID NOT NULL, "tenant_id" UUID NOT NULL, "by_user_id" UUID NOT NULL, "reason" TEXT NOT NULL, "at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "climate_stop_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "climate_help" (
    "id" UUID NOT NULL, "tenant_id" UUID NOT NULL, "party_id" UUID NOT NULL, "cover_id" UUID NOT NULL, "area" TEXT NOT NULL, "story" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ASKED', "amount_paisa" BIGINT, "decided_by_user_id" UUID, "decided_at" TIMESTAMP(3), "note" TEXT, "created_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "climate_help_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "climate_help_ok" CHECK (status IN ('ASKED','GIVEN','NOT_GIVEN') AND (status <> 'GIVEN' OR amount_paisa > 0))
);
-- A family can ask once for each cover.
CREATE UNIQUE INDEX "climate_help_cover_id_key" ON "climate_help"("cover_id");

CREATE TABLE "climate_ask" (
    "id" UUID NOT NULL, "tenant_id" UUID NOT NULL, "event_id" UUID NOT NULL, "policy_id" UUID NOT NULL, "party_id" UUID NOT NULL,
    "answer" TEXT, "claim_id" UUID, "asked_at" TIMESTAMP(3) NOT NULL, "answered_at" TIMESTAMP(3),
    CONSTRAINT "climate_ask_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "climate_ask_event_id_policy_id_key" ON "climate_ask"("event_id", "policy_id");
CREATE INDEX "climate_ask_party_id_idx" ON "climate_ask"("party_id");

-- Where a customer says they live. Only used to ask them after a flood.
CREATE TABLE "customer_area" ( "party_id" UUID NOT NULL, "area" TEXT NOT NULL, "updated_at" TIMESTAMP(3) NOT NULL, CONSTRAINT "customer_area_pkey" PRIMARY KEY ("party_id") );

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['climate_event','climate_payment','climate_stop','climate_help','climate_ask'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_bypass() OR tenant_id = app_tenant()) WITH CHECK (app_bypass() OR tenant_id = app_tenant())', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rokkhok_app') THEN
    GRANT SELECT, INSERT, UPDATE ON climate_event, climate_help, climate_ask, customer_area TO rokkhok_app;
    GRANT SELECT, INSERT ON climate_payment, climate_stop TO rokkhok_app;
  END IF;
END $$;
CREATE TRIGGER climate_payment_append_only BEFORE UPDATE OR DELETE ON climate_payment FOR EACH ROW EXECUTE FUNCTION core_append_only();
CREATE TRIGGER climate_stop_append_only BEFORE UPDATE OR DELETE ON climate_stop FOR EACH ROW EXECUTE FUNCTION core_append_only();

-- Money for an event needs two signatures, or a signed payout plan that has not been stopped and whose cap still has room.
CREATE OR REPLACE FUNCTION climate_payment_allowed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE plan record; used bigint;
BEGIN
  IF NOT NEW.automatic THEN
    IF NOT EXISTS (SELECT 1 FROM climate_event WHERE id = NEW.event_id AND tenant_id = NEW.tenant_id AND status = 'SIGNED')
      THEN RAISE EXCEPTION 'no payment before two people signed the event'; END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO plan FROM dated_setting WHERE id = NEW.plan_id AND tenant_id = NEW.tenant_id AND key = 'QUAKE_PLAN' AND status = 'APPROVED';
  IF plan.id IS NULL OR (plan.value->>'until')::date < NEW.created_at::date THEN RAISE EXCEPTION 'no valid signed payout plan'; END IF;
  IF EXISTS (SELECT 1 FROM climate_stop WHERE tenant_id = NEW.tenant_id AND at >= plan.decided_at) THEN RAISE EXCEPTION 'automatic payout was stopped'; END IF;
  IF NOT EXISTS (SELECT 1 FROM climate_event WHERE id = NEW.event_id AND tenant_id = NEW.tenant_id AND danger = 'EARTHQUAKE') THEN RAISE EXCEPTION 'only an earthquake pays without signing the event'; END IF;
  SELECT coalesce(sum(amount_paisa), 0) INTO used FROM climate_payment WHERE tenant_id = NEW.tenant_id AND automatic AND created_at > NEW.created_at - interval '72 hours';
  IF used + NEW.amount_paisa > (plan.value->>'capPaisa')::bigint THEN RAISE EXCEPTION 'over the cap of the signed payout plan'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER climate_payment_allowed BEFORE INSERT ON climate_payment FOR EACH ROW EXECUTE FUNCTION climate_payment_allowed();
