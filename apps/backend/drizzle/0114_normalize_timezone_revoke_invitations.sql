-- Normalise stored Cron Trigger configs whose timezone is the empty string to
-- UTC, the zone it resolved to. The strict timezoneSchema rejects "", so without
-- this the scheduler skips the Trigger and listing or updating it fails.
-- Idempotent: a second run matches no row.
UPDATE "trigger"
SET "config" = jsonb_set("config", '{timezone}', '"UTC"'::jsonb, false)
WHERE "type" = 'cron'
  AND jsonb_typeof("config") = 'object'
  AND "config" ->> 'timezone' = '';
--> statement-breakpoint
-- Revoke pending invitations whose inviter no longer has authority (#2432).
--
-- Demoting, removing or deleting an admin used to leave their pending
-- invitations valid until they expired; deleting the User leaves invited_by
-- NULL. A current Organization admin and a super admin (user.role = 'admin')
-- still have authority to invite. Runs in production via scripts/migrate.ts,
-- not dev (drizzle-kit push skips data migrations). Idempotent: a second run
-- finds only rows the first run already deleted.
DELETE FROM "invitation" AS i
WHERE i."status" = 'pending'
  AND NOT EXISTS (
    SELECT 1
    FROM "organization_member" AS m
    WHERE m."organization_id" = i."organization_id"
      AND m."user_id" = i."invited_by"
      AND m."role" = 'admin'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM "user" AS u
    WHERE u."id" = i."invited_by"
      AND u."role" = 'admin'
  );
