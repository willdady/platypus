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
CREATE UNIQUE INDEX "idx_agent_session_turn_running" ON "agent_session_turn" USING btree ("agent_session_id") WHERE "agent_session_turn"."status" = 'running';