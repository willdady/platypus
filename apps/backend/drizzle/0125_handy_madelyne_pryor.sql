ALTER TABLE "agent_session_message" ADD COLUMN "memory_excluded" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Memory may read at most the User's five most recently active Sessions per
-- Agent in each Workspace, and only those active in the last 30 days. Everything
-- else, including every Trigger run and A2A Session, is excluded (#2546).
WITH eligible AS (
  SELECT
    s."id",
    row_number() OVER (
      PARTITION BY s."workspace_id", s."agent_id"
      ORDER BY COALESCE(s."last_turn_at", s."created_at") DESC,
               s."created_at" DESC,
               s."id" DESC
    ) AS session_rank
  FROM "agent_session" AS s
  WHERE s."trigger_run_id" IS NULL
    AND s."a2a_endpoint_id" IS NULL
    AND COALESCE(s."last_turn_at", s."created_at") >= now() - interval '30 days'
)
UPDATE "agent_session_message" AS m
SET "memory_excluded" = true
FROM "agent_session" AS s
LEFT JOIN eligible AS e ON e."id" = s."id"
WHERE m."agent_session_id" = s."id"
  AND (e."id" IS NULL OR e."session_rank" > 5);
