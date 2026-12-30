import { eq, sql } from "drizzle-orm";
import type { Tx } from "../index.ts";
import { workspace as workspaceTable } from "../db/schema.ts";

export const MEMORY_RECENT_SESSION_LIMIT = 5;
export const MEMORY_RECENT_SESSION_DAYS = 30;

// why: turning Memory on must not mark a Workspace's whole history as readable.
export const applyMemoryLimitOnEnable = async (
  exec: Tx,
  workspaceId: string,
  nextExtractionProviderId: string | null | undefined,
): Promise<void> => {
  if (!nextExtractionProviderId) return;

  const [workspace] = await exec
    .select({
      memoryExtractionProviderId: workspaceTable.memoryExtractionProviderId,
    })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .for("update");
  if (!workspace || workspace.memoryExtractionProviderId !== null) return;

  await exec.execute(sql`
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
      WHERE s."workspace_id" = ${workspaceId}
        AND s."trigger_run_id" IS NULL
        AND s."a2a_endpoint_id" IS NULL
        AND s."parent_agent_session_id" IS NULL
        AND COALESCE(s."last_turn_at", s."created_at") >= now() - make_interval(days => ${MEMORY_RECENT_SESSION_DAYS})
    )
    UPDATE "agent_session_message" AS m
    SET "memory_excluded" = true
    FROM "agent_session" AS s
    LEFT JOIN eligible AS e ON e."id" = s."id"
    WHERE m."agent_session_id" = s."id"
      AND s."workspace_id" = ${workspaceId}
      AND (e."id" IS NULL OR e."session_rank" > ${MEMORY_RECENT_SESSION_LIMIT})
      AND (
        s."last_memory_processed_at" IS NULL
        OR m."created_at" > s."last_memory_processed_at"
      )
  `);
};
