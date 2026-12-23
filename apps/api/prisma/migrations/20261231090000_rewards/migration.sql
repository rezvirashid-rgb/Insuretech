-- Rewards for lowering a risk (ADR-027). Off until two people switch them on.
CREATE TABLE reward_claim (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  party_id uuid NOT NULL REFERENCES party(id),
  action text NOT NULL CHECK (action IN ('GOODS_RAISED', 'HEALTH_CHECK', 'CLAIM_FREE')),
  year int NOT NULL,
  proof text NOT NULL,
  status text NOT NULL CHECK (status IN ('ASKED', 'APPROVED', 'REFUSED', 'RELEASED', 'PAID')),
  amount_paisa bigint CHECK (amount_paisa > 0),
  note text,
  decided_by_user_id uuid,
  released_by_user_id uuid,
  decided_at timestamptz,
  paid_at timestamptz,
  provider_ref text,
  created_at timestamptz NOT NULL,
  UNIQUE (party_id, action, year),
  CHECK (released_by_user_id IS NULL OR released_by_user_id <> decided_by_user_id)
);
ALTER TABLE reward_claim ENABLE ROW LEVEL SECURITY;
ALTER TABLE reward_claim FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON reward_claim USING (app_bypass() OR tenant_id = app_tenant()) WITH CHECK (app_bypass() OR tenant_id = app_tenant());
GRANT SELECT, INSERT, UPDATE ON reward_claim TO rokkhok_app;
