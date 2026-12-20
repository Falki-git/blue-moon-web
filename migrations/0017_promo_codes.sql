-- Promo codes: custom per-night prices the owner hands to returning guests.
--
-- A code carries its own price for each season month. A month left NULL has no custom
-- price, so the website's price applies. Codes can be used any number of times until
-- they expire; expires_on is the last day (inclusive, Croatian date) a code is accepted,
-- and NULL means it never expires. Codes are stored uppercase and matched
-- case-insensitively by normalising the input before the lookup.
--
-- reservations.promo_code records the code a stay was booked with, as text, so it
-- survives the code being renamed or deleted later. Existing rows correctly stay NULL.
--
-- Apply with:
--   wrangler d1 execute blue-moon-dev  --env development --local  --file=migrations/0017_promo_codes.sql
--   wrangler d1 execute blue-moon-dev  --env development --remote --file=migrations/0017_promo_codes.sql
--   wrangler d1 execute blue-moon-prod --env production  --remote --file=migrations/0017_promo_codes.sql

CREATE TABLE IF NOT EXISTS promo_codes (
  id          TEXT    PRIMARY KEY,
  code        TEXT    NOT NULL UNIQUE,   -- uppercase A-Z / 0-9, 4-12 characters
  jun_eur     INTEGER,                   -- per-night price, NULL = website price
  jul_eur     INTEGER,
  aug_eur     INTEGER,
  sep_eur     INTEGER,
  note        TEXT,
  expires_on  TEXT,                      -- YYYY-MM-DD inclusive, NULL = never expires
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

ALTER TABLE reservations ADD COLUMN promo_code TEXT;

-- Name must match the filename exactly, including the .sql extension: `wrangler d1
-- migrations apply` compares filenames against this column, so a name recorded without
-- the extension makes wrangler think the migration is unapplied and re-run it.
INSERT INTO d1_migrations (name) VALUES ('0017_promo_codes.sql');
