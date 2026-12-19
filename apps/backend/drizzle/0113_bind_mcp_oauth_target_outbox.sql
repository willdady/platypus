CREATE TABLE "outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"workspace_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"available_at" timestamp DEFAULT now() NOT NULL,
	"expires_at" timestamp NOT NULL,
	"lease_until" timestamp,
	"last_error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "outbox_kind_allowed" CHECK ("outbox"."kind" in ('webhook', 'event_trigger', 'a2a_push')),
	CONSTRAINT "outbox_status_allowed" CHECK ("outbox"."status" in ('pending', 'processing'))
);
--> statement-breakpoint
ALTER TABLE "mcp_oauth_state" ADD COLUMN "target_url" text;--> statement-breakpoint
ALTER TABLE "mcp_oauth_state" ADD COLUMN "target_auth_type" text;--> statement-breakpoint
ALTER TABLE "outbox" ADD CONSTRAINT "outbox_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "unique_outbox_webhook" ON "outbox" USING btree ("kind","key") WHERE "outbox"."kind" = 'webhook';--> statement-breakpoint
CREATE UNIQUE INDEX "unique_outbox_a2a_active" ON "outbox" USING btree ("kind","key") WHERE "outbox"."kind" = 'a2a_push' and "outbox"."status" in ('pending', 'processing');--> statement-breakpoint
CREATE UNIQUE INDEX "unique_outbox_pending_event_trigger" ON "outbox" USING btree ("key") WHERE "outbox"."kind" = 'event_trigger' and "outbox"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "idx_outbox_status_available_at" ON "outbox" USING btree ("status","available_at");--> statement-breakpoint
CREATE INDEX "idx_outbox_expires_at" ON "outbox" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_outbox_workspace_id" ON "outbox" USING btree ("workspace_id");