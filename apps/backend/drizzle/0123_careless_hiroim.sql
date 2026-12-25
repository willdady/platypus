ALTER TABLE "agent" ADD COLUMN "archived_at" timestamp;--> statement-breakpoint
-- Sessions with no Agent, or whose Agent no longer exists, are deleted by the 5.0
-- upgrade (#2508). A migration cannot reach stored files, so record each losing
-- Session's prefix first (organizationId/workspaceId/agentSessionId/, as
-- agentSessionStorageKeyPrefix builds it); the backend removes those prefixes after startup.
INSERT INTO "stored_file_cleanup" ("prefix")
SELECT w."organization_id" || '/' || s."workspace_id" || '/' || s."id" || '/'
FROM "agent_session" AS s
INNER JOIN "workspace" AS w ON w."id" = s."workspace_id"
WHERE s."agent_id" IS NULL
   OR NOT EXISTS (SELECT 1 FROM "agent" AS a WHERE a."id" = s."agent_id");--> statement-breakpoint
-- Each deleted Session takes its messages, summaries and A2A tasks with it. A
-- Trigger run stays without a Transcript; Artifacts and Notifications stay with
-- their source cleared.
DELETE FROM "agent_session" AS s
WHERE s."agent_id" IS NULL
   OR NOT EXISTS (SELECT 1 FROM "agent" AS a WHERE a."id" = s."agent_id");--> statement-breakpoint
ALTER TABLE "agent_session" ALTER COLUMN "agent_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD CONSTRAINT "agent_session_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;
