-- Lets the owner switch a promo code off by hand without deleting it. An inactive code
-- is refused on the booking page exactly like an unknown one, and can be switched back
-- on at any time. Expiry is separate: a code is usable only while it is active AND not
-- past its expiry date.
--
-- Every existing code stays active.
--
-- Apply with:
--   wrangler d1 execute blue-moon-dev  --env development --local  --file=migrations/0018_promo_code_active.sql
--   wrangler d1 execute blue-moon-dev  --env development --remote --file=migrations/0018_promo_code_active.sql
--   wrangler d1 execute blue-moon-prod --env production  --remote --file=migrations/0018_promo_code_active.sql

ALTER TABLE promo_codes ADD COLUMN active INTEGER NOT NULL DEFAULT 1;

-- Name must match the filename exactly, including the .sql extension: `wrangler d1
-- migrations apply` compares filenames against this column, so a name recorded without
-- the extension makes wrangler think the migration is unapplied and re-run it.
INSERT INTO d1_migrations (name) VALUES ('0018_promo_code_active.sql');
