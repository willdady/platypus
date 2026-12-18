import { and, eq, inArray } from "drizzle-orm";
import { db, type Executor, type Tx } from "../index.ts";
import {
  agent as agentTable,
  chat as chatTable,
  skill as skillTable,
  trigger as triggerTable,
  triggerRun as triggerRunTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import { logger } from "../logger.ts";
import { chatRunIsLive } from "../runs/chat-run-heartbeat.ts";
import { cancelRun } from "../runs/run-cancel.ts";
import { runRegistry } from "../runs/run-registry.ts";
import { prepareWorkspaceSandboxTeardown } from "../sandbox/teardown.ts";
import {
  skillStorageKeyPrefix,
  workspaceStorageKeyPrefix,
} from "../storage/keys.ts";
import { deleteStoredPrefix } from "../storage/utils.ts";
import { errorMessage } from "../utils/error-message.ts";
import { deleteAvatar } from "./avatar.ts";

export type WorkspaceDeletionScope = {
  orgId: string;
  workspaceId: string;
};

const LIVE_RUN_POLL_MS = 25;

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const liveWorkspaceRunIds = async (
  executor: Executor,
  workspaceIds: readonly string[],
): Promise<Set<string>> => {
  if (workspaceIds.length === 0) return new Set();
  const now = Date.now();
  const live = new Set<string>();

  const runningChats = await executor
    .select({
      id: chatTable.id,
      status: chatTable.status,
      runHeartbeatAt: chatTable.runHeartbeatAt,
    })
    .from(chatTable)
    .where(
      and(
        inArray(chatTable.workspaceId, workspaceIds),
        eq(chatTable.status, "running"),
      ),
    );
  for (const chat of runningChats) {
    if (chatRunIsLive(chat, now) || runRegistry.has(chat.id)) {
      live.add(chat.id);
    }
  }

  const runningTriggerRuns = await executor
    .select({
      id: triggerRunTable.id,
      chatId: chatTable.id,
      status: chatTable.status,
      runHeartbeatAt: chatTable.runHeartbeatAt,
    })
    .from(triggerRunTable)
    .innerJoin(triggerTable, eq(triggerTable.id, triggerRunTable.triggerId))
    .leftJoin(chatTable, eq(chatTable.triggerRunId, triggerRunTable.id))
    .where(
      and(
        inArray(triggerTable.workspaceId, workspaceIds),
        eq(triggerRunTable.status, "running"),
      ),
    );
  for (const run of runningTriggerRuns) {
    const chatIsLive =
      run.chatId !== null &&
      run.status !== null &&
      run.runHeartbeatAt !== null &&
      chatRunIsLive(
        { status: run.status, runHeartbeatAt: run.runHeartbeatAt },
        now,
      );
    if (run.chatId === null || chatIsLive || runRegistry.has(run.id)) {
      live.add(run.id);
    }
  }

  return live;
};

const cancelWorkspaceRun = async (runId: string): Promise<void> => {
  try {
    await cancelRun(runId);
  } catch (error) {
    logger.error(
      { runId, error: errorMessage(error) },
      "Failed to cancel a run in a deleted Workspace",
    );
  }
};

const stopLiveWorkspaceRuns = async (
  workspaceIds: readonly string[],
): Promise<void> => {
  if (workspaceIds.length === 0) return;
  const cancelled = new Set<string>();
  for (;;) {
    const live = await liveWorkspaceRunIds(db, workspaceIds);
    if (live.size === 0) return;
    const toCancel = [...live].filter((runId) => !cancelled.has(runId));
    for (const runId of toCancel) cancelled.add(runId);
    await Promise.all(toCancel.map(cancelWorkspaceRun));
    await pause(LIVE_RUN_POLL_MS);
  }
};

class LiveWorkspaceRunsRemainError extends Error {}

export const withWorkspaceRunsStopped = async <T>(
  scopes: readonly WorkspaceDeletionScope[],
  work: (tx: Tx) => Promise<T>,
): Promise<T> => {
  const workspaceIds = scopes.map(({ workspaceId }) => workspaceId);
  for (;;) {
    await stopLiveWorkspaceRuns(workspaceIds);
    try {
      return await db.transaction(async (tx) => {
        if (workspaceIds.length > 0) {
          await tx
            .select({ id: workspaceTable.id })
            .from(workspaceTable)
            .where(inArray(workspaceTable.id, workspaceIds))
            .for("update");
        }
        if ((await liveWorkspaceRunIds(tx, workspaceIds)).size > 0) {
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

export const prepareWorkspaceCleanup = async (scope: {
  orgId: string;
  workspaceId: string;
}): Promise<() => Promise<void>> => {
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
  await tx
    .delete(triggerTable)
    .where(eq(triggerTable.workspaceId, workspaceId));
  await tx.delete(agentTable).where(eq(agentTable.workspaceId, workspaceId));
  await tx.delete(workspaceTable).where(eq(workspaceTable.id, workspaceId));
};
