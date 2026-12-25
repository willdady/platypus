CREATE TABLE "user_fact" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"text" text NOT NULL,
	"author" text NOT NULL,
	"agent_session_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_fact_author_allowed" CHECK ("user_fact"."author" in ('user', 'agent', 'job'))
);
--> statement-breakpoint
ALTER TABLE "user_fact" ADD CONSTRAINT "user_fact_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_fact" ADD CONSTRAINT "user_fact_agent_session_id_agent_session_id_fk" FOREIGN KEY ("agent_session_id") REFERENCES "public"."agent_session"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_user_fact_workspace_id" ON "user_fact" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "idx_user_fact_agent_session_id" ON "user_fact" USING btree ("agent_session_id");