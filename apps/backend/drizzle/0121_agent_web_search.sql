ALTER TABLE "agent" ADD COLUMN "search" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- An Agent keeps Web search only when it has at least one Trigger and every
-- Trigger it has searched (#2685). Agents with no Triggers, or with any Trigger
-- that had search off, start off.
UPDATE "agent"
SET "search" = true
WHERE EXISTS (
  SELECT 1 FROM "trigger" WHERE "trigger"."agent_id" = "agent"."id"
)
AND NOT EXISTS (
  SELECT 1 FROM "trigger"
  WHERE "trigger"."agent_id" = "agent"."id" AND "trigger"."search" = false
);--> statement-breakpoint
ALTER TABLE "agent_session_inbox" DROP COLUMN "search";--> statement-breakpoint
ALTER TABLE "trigger" DROP COLUMN "search";