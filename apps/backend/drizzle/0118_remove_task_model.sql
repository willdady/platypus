ALTER TABLE "blueprint" DROP CONSTRAINT "blueprint_task_model_provider_id_provider_id_fk";
--> statement-breakpoint
ALTER TABLE "workspace" DROP CONSTRAINT "workspace_task_model_provider_id_provider_id_fk";
--> statement-breakpoint
DROP INDEX "idx_blueprint_task_model_provider_id";--> statement-breakpoint
DROP INDEX "idx_workspace_task_model_provider_id";--> statement-breakpoint
ALTER TABLE "blueprint" DROP COLUMN "task_model_provider_id";--> statement-breakpoint
ALTER TABLE "provider" DROP COLUMN "task_model_id";--> statement-breakpoint
ALTER TABLE "provider" DROP COLUMN "task_model_settings";--> statement-breakpoint
ALTER TABLE "workspace" DROP COLUMN "task_model_provider_id";