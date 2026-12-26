DROP TABLE "memory_daily_summary" CASCADE;--> statement-breakpoint
-- Stored snapshots held rendered memory text. Clear them so each Session takes a fresh facts-and-recaps snapshot.
UPDATE "agent_session" SET "memory_snapshot" = NULL WHERE "memory_snapshot" IS NOT NULL;
