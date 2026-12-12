-- Public visibility checks need only the keys screening hides. Building this
-- index took 32 ms on 320,000 local readings. Reading writes wait during the build.
CREATE INDEX IF NOT EXISTS "itemReading_screened_out_idx" ON "itemReading" ("itemKey") WHERE "screenedOut";
