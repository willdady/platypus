DROP INDEX "idx_chat_workspace_pinned_created";--> statement-breakpoint
DROP INDEX "idx_chat_provider_id";--> statement-breakpoint
CREATE INDEX "idx_chat_workspace_created" ON "chat" USING btree ("workspace_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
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
ALTER TABLE "chat" DROP COLUMN "max_steps";