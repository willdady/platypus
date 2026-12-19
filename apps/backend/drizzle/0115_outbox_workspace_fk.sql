-- Settled rows go (no retention needed), and old Webhook/A2A rows that embedded copied secrets are discarded; pending event-trigger rows keep their unchanged payload. Orphans go with their Workspace before the foreign key is added.
DELETE FROM "outbox"
WHERE "status" IN ('delivered', 'dropped')
   OR "kind" <> 'event_trigger'
   OR "workspace_id" IS NULL
   OR NOT EXISTS (SELECT 1 FROM "workspace" WHERE "workspace"."id" = "outbox"."workspace_id");--> statement-breakpoint
ALTER TABLE "outbox" DROP CONSTRAINT "outbox_status_allowed";--> statement-breakpoint
ALTER TABLE "outbox" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox" ADD CONSTRAINT "outbox_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_outbox_workspace_id" ON "outbox" USING btree ("workspace_id");--> statement-breakpoint
ALTER TABLE "outbox" DROP COLUMN "settled_at";--> statement-breakpoint
ALTER TABLE "outbox" ADD CONSTRAINT "outbox_status_allowed" CHECK ("outbox"."status" in ('pending', 'processing'));