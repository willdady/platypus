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
ALTER TABLE "agent_session" RENAME CONSTRAINT "chat_one_binding" TO "agent_session_one_binding";--> statement-breakpoint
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
ALTER INDEX "idx_chat_workspace_created" RENAME TO "idx_agent_session_workspace_created";--> statement-breakpoint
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
ALTER INDEX "idx_notification_source_chat_id" RENAME TO "idx_notification_source_agent_session_id";