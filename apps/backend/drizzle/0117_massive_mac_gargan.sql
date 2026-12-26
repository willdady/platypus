CREATE TABLE "agent_session_inbox" (
	"agent_session_id" text NOT NULL,
	"id" text NOT NULL,
	"position" integer NOT NULL,
	"kind" text DEFAULT 'user' NOT NULL,
	"delivery" text,
	"parts" jsonb NOT NULL,
	"search" boolean DEFAULT false NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"taken_by" text,
	"task_agent_session_id" text,
	"task_outcome" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "agent_session_inbox_agent_session_id_id_pk" PRIMARY KEY("agent_session_id","id"),
	CONSTRAINT "unique_agent_session_inbox_task_agent_session_id" UNIQUE("task_agent_session_id"),
	CONSTRAINT "agent_session_inbox_kind_allowed" CHECK ("agent_session_inbox"."kind" in ('user', 'task_result')),
	CONSTRAINT "agent_session_inbox_delivery_allowed" CHECK ("agent_session_inbox"."delivery" is null or "agent_session_inbox"."delivery" in ('steer', 'queue')),
	CONSTRAINT "agent_session_inbox_state_allowed" CHECK ("agent_session_inbox"."state" in ('waiting', 'delivered', 'removed')),
	CONSTRAINT "agent_session_inbox_kind_fields" CHECK (("agent_session_inbox"."kind" = 'user' and "agent_session_inbox"."delivery" is not null and "agent_session_inbox"."task_agent_session_id" is null and "agent_session_inbox"."task_outcome" is null) or ("agent_session_inbox"."kind" = 'task_result' and "agent_session_inbox"."delivery" is null and "agent_session_inbox"."task_agent_session_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "agent_session_inbox" ADD CONSTRAINT "agent_session_inbox_agent_session_id_agent_session_id_fk" FOREIGN KEY ("agent_session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_session_inbox" ADD CONSTRAINT "agent_session_inbox_task_agent_session_id_agent_session_id_fk" FOREIGN KEY ("task_agent_session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_agent_session_inbox_state" ON "agent_session_inbox" USING btree ("state","agent_session_id","position");