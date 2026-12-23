-- Help is money going out, so it takes two people like every other payment.
ALTER TABLE climate_help ADD COLUMN "released_by_user_id" UUID, ADD COLUMN "released_at" TIMESTAMP(3), ADD COLUMN "provider_ref" TEXT, ADD COLUMN "paid_at" TIMESTAMP(3);
ALTER TABLE climate_help DROP CONSTRAINT climate_help_ok;
ALTER TABLE climate_help ADD CONSTRAINT climate_help_ok CHECK (status IN ('ASKED','GIVEN','RELEASED','PAID','NOT_GIVEN')
  AND (status IN ('ASKED','NOT_GIVEN') OR (amount_paisa > 0 AND decided_by_user_id IS NOT NULL))
  AND (status NOT IN ('RELEASED','PAID') OR (released_by_user_id IS NOT NULL AND released_by_user_id <> decided_by_user_id)));
-- A family on an organisation's list may have no customer record of its own.
ALTER TABLE climate_help ALTER COLUMN party_id DROP NOT NULL;
