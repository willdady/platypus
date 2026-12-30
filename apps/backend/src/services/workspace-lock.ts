import { eq } from "drizzle-orm";
import type { Tx } from "../index.ts";
import { workspace as workspaceTable } from "../db/schema.ts";
import { NotFoundError } from "../errors.ts";

export const lockWorkspace = async (
  tx: Tx,
  workspaceId: string,
  ownerId?: string,
): Promise<void> => {
  const [workspace] = await tx
    .select({ id: workspaceTable.id, ownerId: workspaceTable.ownerId })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .for("update");
  if (!workspace || (ownerId !== undefined && workspace.ownerId !== ownerId)) {
    throw new NotFoundError("Workspace not found");
  }
};
