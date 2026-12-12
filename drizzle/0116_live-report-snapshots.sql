-- The worker checks for withdrawn reports every minute, even in libraries with no reports.
-- Match takeDownWithdrawnOrphans so only live report snapshots need a lookup.
-- The build holds off snapshot writes (4.7 s locally on 601,448 rows with 7 GiB of TOAST data).
CREATE INDEX IF NOT EXISTS "sourceSnapshot_live_report_idx" ON "sourceSnapshot" ("itemKey")
WHERE payload ? 'pageUrl' AND payload ->> 'state' = 'live';
