CREATE TABLE "stored_file_cleanup" (
	"prefix" text PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);--> statement-breakpoint
-- Chats with no Agent, or whose Agent no longer exists, are deleted by the 5.0
-- upgrade (#2495). A migration cannot reach stored files, so record each losing
-- Chat's prefix first (organizationId/workspaceId/chatId/, as chatStorageKeyPrefix
-- builds it); the backend removes those prefixes after startup.
INSERT INTO "stored_file_cleanup" ("prefix")
SELECT w."organization_id" || '/' || c."workspace_id" || '/' || c."id" || '/'
FROM "chat" AS c
INNER JOIN "workspace" AS w ON w."id" = c."workspace_id"
WHERE c."agent_id" IS NULL
   OR NOT EXISTS (SELECT 1 FROM "agent" AS a WHERE a."id" = c."agent_id");--> statement-breakpoint
-- Each deleted Chat takes its messages, summaries and A2A tasks with it. A
-- Trigger run stays without a Transcript; Artifacts and Notifications stay with
-- their source cleared.
DELETE FROM "chat" AS c
WHERE c."agent_id" IS NULL
   OR NOT EXISTS (SELECT 1 FROM "agent" AS a WHERE a."id" = c."agent_id");--> statement-breakpoint
DROP INDEX "idx_chat_workspace_pinned_created";--> statement-breakpoint
DROP INDEX "idx_chat_provider_id";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "title";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "is_pinned";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "title_failures";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "provider_id";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "model_id";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "instructions";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "temperature";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "top_p";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "top_k";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "seed";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "presence_penalty";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "frequency_penalty";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "reasoning_thinking";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "reasoning_effort";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "thinking_budget";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "max_steps";--> statement-breakpoint
ALTER TABLE "blueprint" DROP CONSTRAINT "blueprint_task_model_provider_id_provider_id_fk";--> statement-breakpoint
ALTER TABLE "workspace" DROP CONSTRAINT "workspace_task_model_provider_id_provider_id_fk";--> statement-breakpoint
DROP INDEX "idx_blueprint_task_model_provider_id";--> statement-breakpoint
DROP INDEX "idx_workspace_task_model_provider_id";--> statement-breakpoint
ALTER TABLE "blueprint" DROP COLUMN "task_model_provider_id";--> statement-breakpoint
ALTER TABLE "provider" DROP COLUMN "task_model_id";--> statement-breakpoint
ALTER TABLE "provider" DROP COLUMN "task_model_settings";--> statement-breakpoint
ALTER TABLE "workspace" DROP COLUMN "task_model_provider_id";--> statement-breakpoint
ALTER TABLE "chat" DROP CONSTRAINT "chat_one_binding";--> statement-breakpoint
ALTER TABLE "chat" RENAME TO "agent_session";--> statement-breakpoint
ALTER TABLE "chat_message" RENAME TO "agent_session_message";--> statement-breakpoint
ALTER TABLE "chat_summary" RENAME TO "agent_session_summary";--> statement-breakpoint
ALTER TABLE "agent_session_message" RENAME COLUMN "chat_id" TO "agent_session_id";--> statement-breakpoint
ALTER TABLE "agent_session_summary" RENAME COLUMN "chat_id" TO "agent_session_id";--> statement-breakpoint
ALTER TABLE "a2a_task" RENAME COLUMN "chat_id" TO "agent_session_id";--> statement-breakpoint
ALTER TABLE "artifact" RENAME COLUMN "source_chat_id" TO "source_agent_session_id";--> statement-breakpoint
ALTER TABLE "notification" RENAME COLUMN "source_chat_id" TO "source_agent_session_id";--> statement-breakpoint
ALTER TABLE "agent_session" RENAME CONSTRAINT "chat_pkey" TO "agent_session_pkey";--> statement-breakpoint
ALTER TABLE "agent_session" RENAME CONSTRAINT "chat_status_allowed" TO "agent_session_status_allowed";--> statement-breakpoint
ALTER TABLE "agent_session" RENAME CONSTRAINT "chat_workspace_id_workspace_id_fk" TO "agent_session_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "agent_session" RENAME CONSTRAINT "chat_a2a_token_id_a2a_token_id_fk" TO "agent_session_a2a_token_id_a2a_token_id_fk";--> statement-breakpoint
ALTER TABLE "agent_session" RENAME CONSTRAINT "chat_trigger_run_id_trigger_run_id_fk" TO "agent_session_trigger_run_id_trigger_run_id_fk";--> statement-breakpoint
ALTER TABLE "agent_session" RENAME CONSTRAINT "chat_id_active_leaf_id_chat_message_chat_id_id_fk" TO "agent_session_active_leaf_fk";--> statement-breakpoint
ALTER TABLE "agent_session" RENAME CONSTRAINT "chat_id_memory_cursor_id_chat_message_chat_id_id_fk" TO "agent_session_memory_cursor_fk";--> statement-breakpoint
ALTER TABLE "agent_session_message" RENAME CONSTRAINT "chat_message_chat_id_id_pk" TO "agent_session_message_agent_session_id_id_pk";--> statement-breakpoint
ALTER TABLE "agent_session_message" RENAME CONSTRAINT "chat_message_chat_id_chat_id_fk" TO "agent_session_message_agent_session_id_agent_session_id_fk";--> statement-breakpoint
ALTER TABLE "agent_session_message" RENAME CONSTRAINT "chat_message_chat_id_parent_id_chat_message_chat_id_id_fk" TO "agent_session_message_parent_fk";--> statement-breakpoint
ALTER TABLE "agent_session_summary" RENAME CONSTRAINT "chat_summary_pkey" TO "agent_session_summary_pkey";--> statement-breakpoint
ALTER TABLE "agent_session_summary" RENAME CONSTRAINT "chat_summary_chat_id_chat_id_fk" TO "agent_session_summary_agent_session_id_agent_session_id_fk";--> statement-breakpoint
ALTER TABLE "agent_session_summary" RENAME CONSTRAINT "chat_summary_chat_id_anchor_id_chat_message_chat_id_id_fk" TO "agent_session_summary_anchor_fk";--> statement-breakpoint
ALTER TABLE "a2a_task" RENAME CONSTRAINT "a2a_task_chat_id_message_id_chat_message_chat_id_id_fk" TO "a2a_task_message_fk";--> statement-breakpoint
ALTER TABLE "artifact" RENAME CONSTRAINT "artifact_source_chat_id_chat_id_fk" TO "artifact_source_agent_session_id_agent_session_id_fk";--> statement-breakpoint
ALTER TABLE "notification" RENAME CONSTRAINT "notification_source_chat_id_chat_id_fk" TO "notification_source_agent_session_id_agent_session_id_fk";--> statement-breakpoint
ALTER INDEX "idx_chat_workspace_updated_at" RENAME TO "idx_agent_session_workspace_updated_at";--> statement-breakpoint
ALTER INDEX "idx_chat_running" RENAME TO "idx_agent_session_running";--> statement-breakpoint
ALTER INDEX "idx_chat_a2a_token_id" RENAME TO "idx_agent_session_a2a_token_id";--> statement-breakpoint
ALTER INDEX "idx_chat_trigger_run_id" RENAME TO "idx_agent_session_trigger_run_id";--> statement-breakpoint
ALTER INDEX "idx_chat_message_chat_id_parent_id" RENAME TO "idx_agent_session_message_agent_session_id_parent_id";--> statement-breakpoint
ALTER INDEX "idx_chat_summary_chat_id_created_at" RENAME TO "idx_agent_session_summary_agent_session_id_created_at";--> statement-breakpoint
ALTER INDEX "idx_chat_summary_chat_id_anchor_id" RENAME TO "idx_agent_session_summary_agent_session_id_anchor_id";--> statement-breakpoint
ALTER INDEX "idx_a2a_task_chat_id_message_id" RENAME TO "idx_a2a_task_agent_session_id_message_id";--> statement-breakpoint
ALTER INDEX "idx_a2a_task_chat_id_reply_id" RENAME TO "idx_a2a_task_agent_session_id_reply_id";--> statement-breakpoint
ALTER INDEX "idx_artifact_source_chat_id" RENAME TO "idx_artifact_source_agent_session_id";--> statement-breakpoint
ALTER INDEX "idx_notification_source_chat_id" RENAME TO "idx_notification_source_agent_session_id";--> statement-breakpoint
CREATE INDEX "idx_agent_session_workspace_created" ON "agent_session" USING btree ("workspace_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "idx_agent_session_agent_id" ON "agent_session" USING btree ("agent_id","workspace_id");--> statement-breakpoint
CREATE TABLE "workspace_agent_hidden" (
	"workspace_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_agent_hidden_workspace_id_agent_id_pk" PRIMARY KEY("workspace_id","agent_id")
);--> statement-breakpoint
ALTER TABLE "workspace_agent_hidden" ADD CONSTRAINT "workspace_agent_hidden_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_agent_hidden" ADD CONSTRAINT "workspace_agent_hidden_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_workspace_agent_hidden_agent_id" ON "workspace_agent_hidden" USING btree ("agent_id");--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "archived_at" timestamp;--> statement-breakpoint
ALTER TABLE "agent_session" ALTER COLUMN "agent_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD CONSTRAINT "agent_session_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- The Chats Tool set was renamed to Sessions; rewrite grants stored under the
-- old id, de-duplicating Agents that already have both. Workspace and Shared
-- Agents share this table. Order is kept (first occurrence wins) since it sets
-- Tool name precedence.
UPDATE "agent"
SET "tool_set_ids" = (
  SELECT jsonb_agg("id" ORDER BY "first")
  FROM (
    SELECT CASE WHEN v = 'chats' THEN 'sessions' ELSE v END AS "id", min(o) AS "first"
    FROM jsonb_array_elements_text("tool_set_ids") WITH ORDINALITY AS t(v, o)
    GROUP BY 1
  ) s
)
WHERE "tool_set_ids" ? 'chats';--> statement-breakpoint
-- The `memory` Tool set is gone (#2545). An Agent still granting it would hit
-- an MCP lookup every turn and fail the Shared Agent reference check.
-- jsonb `-` drops every matching element and keeps the rest in order.
UPDATE "agent"
SET "tool_set_ids" = "tool_set_ids" - 'memory'
WHERE "tool_set_ids" ? 'memory';--> statement-breakpoint
ALTER TABLE "workspace" DROP COLUMN "max_daily_summaries";--> statement-breakpoint
ALTER TABLE "agent_session_message" ADD COLUMN "memory_excluded" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Memory may read at most the User's five most recently active Sessions per
-- Agent in each Workspace, and only those active in the last 30 days. Everything
-- else, including every Trigger run and A2A Session, is excluded (#2546).
WITH eligible AS (
  SELECT
    s."id",
    row_number() OVER (
      PARTITION BY s."workspace_id", s."agent_id"
      ORDER BY COALESCE(s."last_turn_at", s."created_at") DESC,
               s."created_at" DESC,
               s."id" DESC
    ) AS session_rank
  FROM "agent_session" AS s
  WHERE s."trigger_run_id" IS NULL
    AND s."a2a_endpoint_id" IS NULL
    AND COALESCE(s."last_turn_at", s."created_at") >= now() - interval '30 days'
)
UPDATE "agent_session_message" AS m
SET "memory_excluded" = true
FROM "agent_session" AS s
LEFT JOIN eligible AS e ON e."id" = s."id"
WHERE m."agent_session_id" = s."id"
  AND (e."id" IS NULL OR e."session_rank" > 5);--> statement-breakpoint
CREATE TABLE "user_fact" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"text" text NOT NULL,
	"author" text NOT NULL,
	"agent_session_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_fact_author_allowed" CHECK ("user_fact"."author" in ('user', 'agent', 'job'))
);--> statement-breakpoint
ALTER TABLE "user_fact" ADD CONSTRAINT "user_fact_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_fact" ADD CONSTRAINT "user_fact_agent_session_id_agent_session_id_fk" FOREIGN KEY ("agent_session_id") REFERENCES "public"."agent_session"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_user_fact_workspace_id" ON "user_fact" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "idx_user_fact_agent_session_id" ON "user_fact" USING btree ("agent_session_id");--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "memory_note_dismissed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE TABLE "agent_session_recap" (
	"agent_session_id" text PRIMARY KEY NOT NULL,
	"recap" text NOT NULL,
	"covered_messages" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"embedding" vector,
	"embedding_provider_id" text,
	"embedding_model_id" text,
	"embedding_dimensions" integer
);--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "memory_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "memory_claim" text;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "memory_claimed_at" timestamp;--> statement-breakpoint
ALTER TABLE "agent_session_recap" ADD CONSTRAINT "agent_session_recap_agent_session_id_agent_session_id_fk" FOREIGN KEY ("agent_session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Memory moves from daily summaries to Session recaps (#2549). Every Session
-- starts over so recaps are built from the messages that are not memory_excluded,
-- and drops its stored snapshot, which held rendered daily-summary text.
UPDATE "agent_session"
SET "memory_extraction_status" = 'pending',
    "last_memory_processed_at" = NULL,
    "memory_cursor_id" = NULL,
    "memory_snapshot" = NULL;--> statement-breakpoint
ALTER TABLE "agent_session_message" ADD COLUMN "memory_facts_read_at" timestamp;--> statement-breakpoint
DROP TABLE "memory_daily_summary" CASCADE;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "parent_agent_session_id" text;--> statement-breakpoint
ALTER TABLE "agent_session" ADD CONSTRAINT "agent_session_parent_agent_session_id_agent_session_id_fk" FOREIGN KEY ("parent_agent_session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_agent_session_parent_agent_session_id" ON "agent_session" USING btree ("parent_agent_session_id");--> statement-breakpoint
ALTER TABLE "agent_session" ADD CONSTRAINT "agent_session_one_binding" CHECK (num_nonnulls("agent_session"."a2a_endpoint_id", "agent_session"."trigger_run_id", "agent_session"."parent_agent_session_id") <= 1);
