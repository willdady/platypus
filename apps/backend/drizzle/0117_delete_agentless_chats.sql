CREATE TABLE "stored_file_cleanup" (
	"prefix" text PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);--> statement-breakpoint
-- Chats with no Agent, or whose Agent no longer exists, are deleted by the 5.0
-- upgrade (#2495). A migration cannot reach stored files, so record each losing
-- Chat's prefix first (organizationId/workspaceId/chatId/, as chatStorageKeyPrefix
-- builds it); the backend removes those prefixes after startup.
INSERT INTO "stored_file_cleanup" ("prefix")
SELECT w."organization_id" || '/' || c."workspace_id" || '/' || c."id" || '/'
FROM "chat" AS c
INNER JOIN "workspace" AS w ON w."id" = c."workspace_id"
WHERE c."agent_id" IS NULL
   OR NOT EXISTS (SELECT 1 FROM "agent" AS a WHERE a."id" = c."agent_id");--> statement-breakpoint
-- Each deleted Chat takes its messages, summaries and A2A tasks with it. A
-- Trigger run stays without a Transcript; Artifacts and Notifications stay with
-- their source cleared.
DELETE FROM "chat" AS c
WHERE c."agent_id" IS NULL
   OR NOT EXISTS (SELECT 1 FROM "agent" AS a WHERE a."id" = c."agent_id");
