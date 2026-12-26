ALTER TABLE "agent_session_recap" ADD COLUMN "embedding" vector;--> statement-breakpoint
ALTER TABLE "agent_session_recap" ADD COLUMN "embedding_provider_id" text;--> statement-breakpoint
ALTER TABLE "agent_session_recap" ADD COLUMN "embedding_model_id" text;--> statement-breakpoint
ALTER TABLE "agent_session_recap" ADD COLUMN "embedding_dimensions" integer;