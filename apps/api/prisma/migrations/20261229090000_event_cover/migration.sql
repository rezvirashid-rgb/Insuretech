-- Cover above a limit (ADR-026). Its shares and premium sit beside the quota share, so every report sees them.
ALTER TABLE ri_cession ALTER COLUMN policy_id DROP NOT NULL;
ALTER TABLE ri_cession ADD COLUMN event_id uuid REFERENCES climate_event(id), ADD COLUMN premium_month text;
ALTER TABLE ri_cession ADD CONSTRAINT ri_cession_what CHECK (num_nonnulls(policy_id, event_id, premium_month) = 1);
CREATE UNIQUE INDEX ri_cession_premium_once ON ri_cession (tenant_id, reinsurer, premium_month) WHERE premium_month IS NOT NULL;
CREATE INDEX ri_cession_event ON ri_cession (event_id) WHERE event_id IS NOT NULL;
