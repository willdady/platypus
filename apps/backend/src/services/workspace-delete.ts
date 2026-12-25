import { eq, inArray } from "drizzle-orm";
import { db, type Tx } from "../index.ts";
import { transactionWithFollowUp, type FollowUpTx } from "../db/transaction.ts";
import {
  agent as agentTable,
  skill as skillTable,
  trigger as triggerTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import {
  hasLiveWorkspaceRuns,
  stopLiveWorkspaceRuns,
} from "../runs/workspace-runs.ts";
import { prepareWorkspaceSandboxTeardown } from "../sandbox/teardown.ts";
import {
  skillStorageKeyPrefix,
  workspaceStorageKeyPrefix,
} from "../storage/keys.ts";
import { deleteStoredPrefix } from "../storage/utils.ts";
import { deleteAvatar } from "./avatar.ts";
import { cancelPendingTriggerRuns } from "./trigger-run-lifecycle.ts";

export type WorkspaceDeletionScope = {
  orgId: string;
  workspaceId: string;
};

class LiveWorkspaceRunsRemainError extends Error {}

export const withWorkspaceRunsStopped = async <T>(
  workspaceIds: readonly string[],
  work: (tx: FollowUpTx) => Promise<T>,
): Promise<T> => {
  for (;;) {
    await stopLiveWorkspaceRuns(workspaceIds);
    try {
      return await transactionWithFollowUp(db, async (tx) => {
        if (workspaceIds.length > 0) {
          await tx
            .select({ id: workspaceTable.id })
            .from(workspaceTable)
            .where(inArray(workspaceTable.id, workspaceIds))
            .for("update");
        }
        if (await hasLiveWorkspaceRuns(tx, workspaceIds)) {
          throw new LiveWorkspaceRunsRemainError();
        }
        return await work(tx);
      });
    } catch (error) {
      if (error instanceof LiveWorkspaceRunsRemainError) continue;
      throw error;
    }
  }
};

export const prepareWorkspaceCleanup = async (
  scope: WorkspaceDeletionScope,
): Promise<() => Promise<void>> => {
  const teardown = await prepareWorkspaceSandboxTeardown(scope.workspaceId);
  const agents = await db
    .select({ avatarKey: agentTable.avatarKey })
    .from(agentTable)
    .where(eq(agentTable.workspaceId, scope.workspaceId));
  const skills = await db
    .select({ id: skillTable.id })
    .from(skillTable)
    .where(eq(skillTable.workspaceId, scope.workspaceId));
  return async () => {
    await teardown();
    await deleteStoredPrefix(workspaceStorageKeyPrefix(scope));
    await Promise.all(agents.map(({ avatarKey }) => deleteAvatar(avatarKey)));
    await Promise.all(
      skills.map(({ id }) =>
        deleteStoredPrefix(
          skillStorageKeyPrefix({ orgId: scope.orgId, skillId: id }),
        ),
      ),
    );
  };
};

export const deleteWorkspaceRows = async (
  tx: Tx,
  workspaceId: string,
): Promise<void> => {
  const triggerIds = tx
    .select({ id: triggerTable.id })
    .from(triggerTable)
    .where(eq(triggerTable.workspaceId, workspaceId));
  // why: no announcement, since the Workspace and its Triggers are about to disappear
  await cancelPendingTriggerRuns(tx, triggerIds);
  await tx
    .delete(triggerTable)
    .where(eq(triggerTable.workspaceId, workspaceId));
  await tx.delete(agentTable).where(eq(agentTable.workspaceId, workspaceId));
  await tx.delete(workspaceTable).where(eq(workspaceTable.id, workspaceId));
};
