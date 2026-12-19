-- Normalise stored Cron Trigger configs whose timezone is the empty string to
-- UTC, the zone it resolved to. The strict timezoneSchema rejects "", so without
-- this the scheduler skips the Trigger and listing or updating it fails.
-- Idempotent: a second run matches no row.
UPDATE "trigger"
SET "config" = jsonb_set("config", '{timezone}', '"UTC"'::jsonb, false)
WHERE "type" = 'cron'
  AND jsonb_typeof("config") = 'object'
  AND "config" ->> 'timezone' = '';
