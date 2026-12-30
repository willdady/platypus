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
	"embedding_model_id" text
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
-- Every message from before the upgrade counts as already read for User facts. A
-- Workspace transferred on 4.x holds the previous Owner's words and no reliable
-- record of which, so reading any would save facts about them for the new Owner.
ALTER TABLE "agent_session_message" ADD COLUMN "memory_facts_read_at" timestamp DEFAULT now();--> statement-breakpoint
ALTER TABLE "agent_session_message" ALTER COLUMN "memory_facts_read_at" DROP DEFAULT;--> statement-breakpoint
DROP TABLE "memory_daily_summary" CASCADE;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "parent_agent_session_id" text;--> statement-breakpoint
ALTER TABLE "agent_session" ADD CONSTRAINT "agent_session_parent_agent_session_id_agent_session_id_fk" FOREIGN KEY ("parent_agent_session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_agent_session_parent_agent_session_id" ON "agent_session" USING btree ("parent_agent_session_id");--> statement-breakpoint
ALTER TABLE "agent_session" ADD CONSTRAINT "agent_session_one_binding" CHECK (num_nonnulls("agent_session"."a2a_endpoint_id", "agent_session"."trigger_run_id", "agent_session"."parent_agent_session_id") <= 1);--> statement-breakpoint
CREATE TABLE "agent_session_inbox" (
	"agent_session_id" text NOT NULL,
	"id" text NOT NULL,
	"position" integer NOT NULL,
	"kind" text DEFAULT 'user' NOT NULL,
	"delivery" text,
	"parts" jsonb NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"taken_by" text,
	"task_agent_session_id" text,
	"task_outcome" text,
	"task_turn_id" text,
	"task_requests" jsonb,
	"parent_turn_id" text,
	"parent_tool_call_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "agent_session_inbox_agent_session_id_id_pk" PRIMARY KEY("agent_session_id","id"),
	CONSTRAINT "unique_agent_session_inbox_task_turn_id" UNIQUE("task_turn_id"),
	CONSTRAINT "agent_session_inbox_kind_allowed" CHECK ("agent_session_inbox"."kind" in ('user', 'task_result')),
	CONSTRAINT "agent_session_inbox_delivery_allowed" CHECK ("agent_session_inbox"."delivery" is null or "agent_session_inbox"."delivery" in ('steer', 'queue')),
	CONSTRAINT "agent_session_inbox_state_allowed" CHECK ("agent_session_inbox"."state" in ('waiting', 'delivered', 'removed')),
	CONSTRAINT "agent_session_inbox_kind_fields" CHECK (("agent_session_inbox"."kind" = 'user' and "agent_session_inbox"."delivery" is not null and "agent_session_inbox"."task_agent_session_id" is null and "agent_session_inbox"."task_outcome" is null and "agent_session_inbox"."task_turn_id" is null and "agent_session_inbox"."task_requests" is null) or ("agent_session_inbox"."kind" = 'task_result' and "agent_session_inbox"."delivery" is null and "agent_session_inbox"."task_agent_session_id" is not null and "agent_session_inbox"."parent_tool_call_id" is null and "agent_session_inbox"."parent_turn_id" is null))
);--> statement-breakpoint
ALTER TABLE "agent_session_inbox" ADD CONSTRAINT "agent_session_inbox_agent_session_id_agent_session_id_fk" FOREIGN KEY ("agent_session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_session_inbox" ADD CONSTRAINT "agent_session_inbox_task_agent_session_id_agent_session_id_fk" FOREIGN KEY ("task_agent_session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_agent_session_inbox_state" ON "agent_session_inbox" USING btree ("state","agent_session_id","position");--> statement-breakpoint
CREATE INDEX "idx_agent_session_inbox_task_agent_session_id" ON "agent_session_inbox" USING btree ("task_agent_session_id");--> statement-breakpoint
CREATE TABLE "agent_session_turn" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_session_id" text NOT NULL,
	"message_id" text,
	"requested_by" text NOT NULL,
	"parent_agent_session_id" text,
	"parent_turn_id" text,
	"parent_tool_call_id" text,
	"causing_agent_ids" jsonb NOT NULL,
	"originating_trigger_id" text,
	"status" text NOT NULL,
	"reply_id" text,
	"error" text,
	"truncated_by_token_limit" boolean DEFAULT false NOT NULL,
	"stopped_at_step_limit" boolean DEFAULT false NOT NULL,
	"usage_by_model" jsonb,
	"started_at" timestamp NOT NULL,
	"ended_at" timestamp,
	CONSTRAINT "agent_session_turn_status_allowed" CHECK ("agent_session_turn"."status" in ('running', 'succeeded', 'failed', 'cancelled')),
	CONSTRAINT "agent_session_turn_requested_by_allowed" CHECK ("agent_session_turn"."requested_by" in ('user', 'automatic', 'agent')),
	CONSTRAINT "agent_session_turn_parent_session" CHECK (("agent_session_turn"."requested_by" = 'agent') = ("agent_session_turn"."parent_agent_session_id" is not null)),
	CONSTRAINT "agent_session_turn_ended" CHECK (("agent_session_turn"."status" = 'running') = ("agent_session_turn"."ended_at" is null))
);
--> statement-breakpoint
ALTER TABLE "agent_session_turn" ADD CONSTRAINT "agent_session_turn_agent_session_id_agent_session_id_fk" FOREIGN KEY ("agent_session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_agent_session_turn_agent_session_id_started_at" ON "agent_session_turn" USING btree ("agent_session_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_agent_session_turn_running" ON "agent_session_turn" USING btree ("agent_session_id") WHERE "agent_session_turn"."status" = 'running';--> statement-breakpoint
CREATE INDEX "idx_agent_session_workspace_last_active" ON "agent_session" USING btree ("workspace_id",coalesce("last_turn_at", "created_at") desc,"id");--> statement-breakpoint
CREATE INDEX "idx_agent_session_workspace_agent_last_active" ON "agent_session" USING btree ("workspace_id","agent_id",coalesce("last_turn_at", "created_at") desc) WHERE "agent_session"."trigger_run_id" is null and "agent_session"."a2a_endpoint_id" is null and "agent_session"."parent_agent_session_id" is null;--> statement-breakpoint
CREATE INDEX "idx_agent_session_message_deleted" ON "agent_session_message" USING btree ("agent_session_id","deleted_at") WHERE "agent_session_message"."deleted_at" is not null;--> statement-breakpoint
-- Personal per-Workspace contexts are retired. Delete them before dropping the
-- column and adding the per-User unique constraint; `drizzle-kit push` does not
-- run this file.
DELETE FROM "context" WHERE "workspace_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "context" DROP CONSTRAINT "unique_context_user_workspace";--> statement-breakpoint
ALTER TABLE "context" DROP CONSTRAINT "context_workspace_id_workspace_id_fk";--> statement-breakpoint
DROP INDEX "idx_context_user_id";--> statement-breakpoint
DROP INDEX "idx_context_workspace_id";--> statement-breakpoint
ALTER TABLE "context" DROP COLUMN "workspace_id";--> statement-breakpoint
ALTER TABLE "context" ADD CONSTRAINT "unique_context_user_id" UNIQUE("user_id");--> statement-breakpoint
-- The Time, Math Conversions and Identifiers Tool sets are gone (#2684). The
-- time tools are on every run without a Tool set, and the other two have no
-- replacement. jsonb `-` drops every matching element and keeps the rest in
-- order, so each Agent keeps every other grant unchanged.
UPDATE "agent"
SET "tool_set_ids" = "tool_set_ids" - 'time' - 'math-conversions' - 'identifiers'
WHERE "tool_set_ids" ? 'time'
   OR "tool_set_ids" ? 'math-conversions'
   OR "tool_set_ids" ? 'identifiers';--> statement-breakpoint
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
ALTER TABLE "trigger" DROP COLUMN "search";--> statement-breakpoint
ALTER TABLE "agent" DROP COLUMN "input_placeholder";--> statement-breakpoint
ALTER TABLE "provider" DROP COLUMN "embedding_dimensions";--> statement-breakpoint
-- Organization-only Providers (#2701). Every Workspace Provider keeps its id
-- and all its settings, moves to its Workspace's Organization and gets one
-- Attachment back to that Workspace. A name already used by another Provider in
-- the Organization is renamed to "<name> (<Workspace name>)", with " 2", " 3",
-- ... appended if needed. The data step stops the upgrade rather than guessing
-- when it meets a row it does not expect.

DO $$
DECLARE
  bad_id text;
  bad_other text;
  provider_id text;
  provider_name text;
  workspace_name text;
  org_id text;
  base_name text;
  candidate text;
  suffix integer;
BEGIN
  -- Every Provider must be on exactly one scope before conversion. The check
  -- constraint holds this on a healthy database; stop loudly if it does not.
  SELECT "id" INTO bad_id
  FROM "provider"
  WHERE ("organization_id" IS NULL) = ("workspace_id" IS NULL)
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'organization-only providers: provider % has an unexpected scope', bad_id;
  END IF;

  SELECT p."id" INTO bad_id
  FROM "provider" p
  LEFT JOIN "workspace" w ON w."id" = p."workspace_id"
  WHERE p."workspace_id" IS NOT NULL AND w."id" IS NULL
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'organization-only providers: provider % belongs to a missing Workspace', bad_id;
  END IF;

  -- A Workspace Provider was never attachable, so an existing Attachment for
  -- one is unexpected data rather than something to paper over.
  SELECT a."resource_id", a."id" INTO bad_id, bad_other
  FROM "attachment" a
  JOIN "provider" p ON p."id" = a."resource_id"
  WHERE a."resource_type" = 'provider' AND p."workspace_id" IS NOT NULL
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'organization-only providers: provider % already has attachment %', bad_id, bad_other;
  END IF;

  INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id", "created_at")
  SELECT gen_random_uuid()::text, p."workspace_id", 'provider', p."id", now()
  FROM "provider" p
  WHERE p."workspace_id" IS NOT NULL;

  -- A Workspace Provider whose name is unique in its Organization keeps it.
  WITH scoped AS (
    SELECT p."id", p."name", w."organization_id"
    FROM "provider" p
    JOIN "workspace" w ON w."id" = p."workspace_id"
    WHERE p."workspace_id" IS NOT NULL
  ),
  all_in_org AS (
    SELECT p."id", p."name", p."organization_id"
    FROM "provider" p
    WHERE p."organization_id" IS NOT NULL
    UNION ALL
    SELECT p."id", p."name", w."organization_id"
    FROM "provider" p
    JOIN "workspace" w ON w."id" = p."workspace_id"
    WHERE p."workspace_id" IS NOT NULL
  )
  UPDATE "provider" p
  SET "organization_id" = s."organization_id",
      "workspace_id" = NULL
  FROM scoped s
  WHERE p."id" = s."id"
    AND NOT EXISTS (
      SELECT 1
      FROM all_in_org o
      WHERE o."organization_id" = s."organization_id"
        AND o."name" = s."name"
        AND o."id" <> s."id"
    );

  -- Rename the rest one at a time in a stable order. Each updated row lands in
  -- the Organization with its final name, so the next lookup sees the names
  -- already taken. Longest possible base is 65 characters and " 2" makes it 67,
  -- well inside the 80-character limit.
  LOOP
    SELECT p."id", p."name", w."name", w."organization_id"
    INTO provider_id, provider_name, workspace_name, org_id
    FROM "provider" p
    JOIN "workspace" w ON w."id" = p."workspace_id"
    WHERE p."workspace_id" IS NOT NULL
    ORDER BY w."organization_id", w."name", w."id", p."id"
    LIMIT 1;
    EXIT WHEN NOT FOUND;

    base_name := provider_name || ' (' || workspace_name || ')';
    candidate := base_name;
    suffix := 2;
    WHILE EXISTS (
      SELECT 1
      FROM "provider"
      WHERE "organization_id" = org_id AND "name" = candidate
    ) LOOP
      candidate := base_name || ' ' || suffix::text;
      suffix := suffix + 1;
    END LOOP;

    IF char_length(candidate) > 80 THEN
      RAISE EXCEPTION 'organization-only providers: provider % would need a name longer than 80 characters', provider_id;
    END IF;

    UPDATE "provider"
    SET "name" = candidate,
        "organization_id" = org_id,
        "workspace_id" = NULL
    WHERE "id" = provider_id;
  END LOOP;

  SELECT "id" INTO bad_id
  FROM "provider"
  WHERE "organization_id" IS NULL OR char_length("name") > 80
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'organization-only providers: provider % has no Organization or a name longer than 80 characters', bad_id;
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "provider" DROP CONSTRAINT "unique_provider_name_workspace";--> statement-breakpoint
ALTER TABLE "provider" DROP CONSTRAINT "provider_scope_exclusive";--> statement-breakpoint
ALTER TABLE "provider" DROP CONSTRAINT "provider_workspace_id_workspace_id_fk";--> statement-breakpoint
DROP INDEX "idx_provider_workspace_id";--> statement-breakpoint
ALTER TABLE "provider" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "provider" DROP COLUMN "workspace_id";--> statement-breakpoint
ALTER TABLE "workspace" DROP COLUMN "provider_self_management";
