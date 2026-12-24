ALTER TABLE "artifact" ADD COLUMN "created_by_agent_id" text;--> statement-breakpoint
ALTER TABLE "artifact" ADD CONSTRAINT "artifact_created_by_agent_id_agent_id_fk" FOREIGN KEY ("created_by_agent_id") REFERENCES "public"."agent"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_artifact_created_by_agent_id" ON "artifact" USING btree ("created_by_agent_id");--> statement-breakpoint
-- Best guess from the source Chat's last Agent. Rows whose source Chat is gone,
-- has no Agent, or names an Agent that no longer exists keep a null creator.
UPDATE "artifact" AS a
SET "created_by_agent_id" = c."agent_id"
FROM "chat" AS c
WHERE a."source_chat_id" = c."id"
  AND c."agent_id" IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM "agent" AS ag WHERE ag."id" = c."agent_id"
  );