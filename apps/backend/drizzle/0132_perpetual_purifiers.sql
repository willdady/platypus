ALTER TABLE "agent_session" DROP CONSTRAINT "agent_session_one_binding";--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "parent_agent_session_id" text;--> statement-breakpoint
ALTER TABLE "agent_session" ADD CONSTRAINT "agent_session_parent_agent_session_id_agent_session_id_fk" FOREIGN KEY ("parent_agent_session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_agent_session_parent_agent_session_id" ON "agent_session" USING btree ("parent_agent_session_id");--> statement-breakpoint
ALTER TABLE "agent_session" ADD CONSTRAINT "agent_session_one_binding" CHECK (num_nonnulls("agent_session"."a2a_endpoint_id", "agent_session"."trigger_run_id", "agent_session"."parent_agent_session_id") <= 1);