-- Personal per-Workspace contexts are retired. Delete them before dropping the
-- column and adding the per-User unique constraint; `drizzle-kit push` does not
-- run this file.
DELETE FROM "context" WHERE "workspace_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "context" DROP CONSTRAINT "unique_context_user_workspace";--> statement-breakpoint
ALTER TABLE "context" DROP CONSTRAINT "context_workspace_id_workspace_id_fk";
--> statement-breakpoint
DROP INDEX "idx_context_user_id";--> statement-breakpoint
DROP INDEX "idx_context_workspace_id";--> statement-breakpoint
ALTER TABLE "context" DROP COLUMN "workspace_id";--> statement-breakpoint
ALTER TABLE "context" ADD CONSTRAINT "unique_context_user_id" UNIQUE("user_id");