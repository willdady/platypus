CREATE TABLE "agent_session_recap" (
	"agent_session_id" text PRIMARY KEY NOT NULL,
	"recap" text NOT NULL,
	"covered_messages" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "memory_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "memory_claim" text;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "memory_claimed_at" timestamp;--> statement-breakpoint
ALTER TABLE "agent_session_recap" ADD CONSTRAINT "agent_session_recap_agent_session_id_agent_session_id_fk" FOREIGN KEY ("agent_session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Memory moves from daily summaries to Session recaps (#2549). Every Session
-- starts over so recaps are built from the messages that are not memory_excluded.
UPDATE "agent_session"
SET "memory_extraction_status" = 'pending',
    "last_memory_processed_at" = NULL,
    "memory_cursor_id" = NULL;
