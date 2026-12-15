import { eq } from "drizzle-orm";
import { db } from "../index.ts";
import { workspace as workspaceTable } from "../db/schema.ts";
import {
  deleteWorkspaceRows,
  prepareWorkspaceCleanup,
} from "./workspace-delete.ts";

export const deleteOwnedWorkspaces = async (userId: string): Promise<void> => {
  const owned = await db
    .select({
      orgId: workspaceTable.organizationId,
      workspaceId: workspaceTable.id,
    })
    .from(workspaceTable)
    .where(eq(workspaceTable.ownerId, userId));
  const cleanups = await Promise.all(owned.map(prepareWorkspaceCleanup));
  try {
    await db.transaction(async (tx) => {
      for (const { workspaceId } of owned) {
        await deleteWorkspaceRows(tx, workspaceId);
      }
    });
  } catch (err) {
    await Promise.all(cleanups.map((cleanUp) => cleanUp.release()));
    throw err;
  }
  await Promise.all(cleanups.map((cleanUp) => cleanUp()));
};
