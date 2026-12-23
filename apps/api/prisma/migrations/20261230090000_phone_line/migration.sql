-- The phone line (ADR-027). One row per call; the words are kept, never audio.
CREATE TABLE phone_call (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  from_number text NOT NULL,
  user_id uuid REFERENCES app_user(id),
  status text NOT NULL CHECK (status IN ('CONSENT', 'OPEN', 'CALL_BACK', 'CALLED_BACK', 'ENDED')),
  state jsonb NOT NULL DEFAULT '{}',
  turns jsonb NOT NULL DEFAULT '[]',
  call_back_reason text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX phone_call_open ON phone_call (tenant_id, status, created_at);
ALTER TABLE phone_call ENABLE ROW LEVEL SECURITY;
ALTER TABLE phone_call FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON phone_call USING (app_bypass() OR tenant_id = app_tenant()) WITH CHECK (app_bypass() OR tenant_id = app_tenant());
GRANT SELECT, INSERT, UPDATE ON phone_call TO rokkhok_app;
