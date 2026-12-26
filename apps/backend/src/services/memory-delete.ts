import { eq, sql } from "drizzle-orm";
import type { db } from "../index.ts";
import {
  userFact as userFactTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import { NotFoundError } from "../errors.ts";

type MemoryDeleteDatabase = typeof db;

export async function deleteAllMemory(
  database: MemoryDeleteDatabase,
  scope: { workspaceId: string; ownerId: string },
): Promise<void> {
  await database.transaction(async (tx) => {
    // why: the job takes the Workspace lock first too, so a transfer or fact write cannot interleave
    const [workspace] = await tx
      .select({ ownerId: workspaceTable.ownerId })
      .from(workspaceTable)
      .where(eq(workspaceTable.id, scope.workspaceId))
      .for("update");
    if (!workspace || workspace.ownerId !== scope.ownerId) {
      throw new NotFoundError("Workspace not found");
    }

    await tx
      .delete(userFactTable)
      .where(eq(userFactTable.workspaceId, scope.workspaceId));

    // why: locking and clearing the claim on every Session before deleting recaps fences a recap being written
    await tx.execute(sql`
      UPDATE "agent_session"
      SET "memory_snapshot" = NULL,
          "memory_claim" = NULL,
          "memory_claimed_at" = NULL,
          "memory_extraction_status" = 'completed',
          "memory_attempts" = 0,
          "last_memory_processed_at" = now(),
          "memory_cursor_id" = "active_leaf_id"
      WHERE "workspace_id" = ${scope.workspaceId}
    `);

    await tx.execute(sql`
      DELETE FROM "agent_session_recap"
      WHERE "agent_session_id" IN (
        SELECT "id" FROM "agent_session"
        WHERE "workspace_id" = ${scope.workspaceId}
      )
    `);

    await tx.execute(sql`
      UPDATE "agent_session_message" AS m
      SET "memory_excluded" = true
      FROM "agent_session" AS s
      WHERE m."agent_session_id" = s."id"
        AND s."workspace_id" = ${scope.workspaceId}
    `);
  });
}
