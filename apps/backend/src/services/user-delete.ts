import { eq } from "drizzle-orm";
import { db } from "../index.ts";
import { workspace as workspaceTable } from "../db/schema.ts";
import { revokePendingInvitations } from "./invitation-revoke.ts";
import {
  deleteWorkspaceRows,
  prepareWorkspaceCleanup,
  withWorkspaceRunsStopped,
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
  await withWorkspaceRunsStopped(
    owned.map(({ workspaceId }) => workspaceId),
    async (tx) => {
      for (const { workspaceId } of owned) {
        await deleteWorkspaceRows(tx, workspaceId);
      }
      await revokePendingInvitations(tx, { invitedBy: userId });
    },
  );
  await Promise.all(cleanups.map((cleanUp) => cleanUp()));
};
