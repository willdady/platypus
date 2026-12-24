DROP INDEX "idx_chat_workspace_pinned_created";--> statement-breakpoint
CREATE INDEX "idx_chat_workspace_created" ON "chat" USING btree ("workspace_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "title";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "is_pinned";--> statement-breakpoint
ALTER TABLE "chat" DROP COLUMN "title_failures";