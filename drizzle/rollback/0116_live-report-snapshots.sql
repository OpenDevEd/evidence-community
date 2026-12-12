-- Older releases can leave the index in place. Dropping it only affects lookup cost.
DROP INDEX IF EXISTS "sourceSnapshot_live_report_idx";
