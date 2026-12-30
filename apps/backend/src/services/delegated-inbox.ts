import { and, eq, isNotNull, notInArray } from "drizzle-orm";
import type { TaskResultOutcome } from "@platypus/schemas";
import { db } from "../index.ts";
import { transactionWithFollowUp, type FollowUpTx } from "../db/transaction.ts";
import {
  agentSession as agentSessionTable,
  agentSessionInbox as agentSessionInboxTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import {
  agentSessionRunIsLive,
  liveAgentSessionRun,
} from "../runs/agent-session-run-heartbeat.ts";
import { cancelRun } from "../runs/run-cancel.ts";
import { runRegistry } from "../runs/run-registry.ts";
import {
  appendEntry,
  appendTaskResult,
  inboxChanged,
  removeWaitingRequests,
  taskRequestOf,
  type InboxRow,
} from "./agent-session-inbox.ts";
import {
  lockAgent,
  lockOwnedWorkspace,
  lockTaskParent,
} from "./agent-session-run-lifecycle.ts";
import {
  requireContinuable,
  type ContinuedRequest,
} from "./continue-delegated.ts";
import {
  loadTaskResultAgentNames,
  taskResultForSessionEnd,
} from "./task-result.ts";

type DelegatedSessionRef = { agentSessionId: string; workspaceId: string };

// why: only a parent Agent's delegation calls this; the locks are a claim's, in a claim's order
export const addDelegatedRequest = async ({
  continues,
  agentSessionId,
  agentId,
  workspaceId,
  ownerId,
  messageId,
  text,
  toolCallId,
}: DelegatedSessionRef & {
  continues: ContinuedRequest;
  agentId: string;
  ownerId: string;
  messageId: string;
  text: string;
  toolCallId: string;
}): Promise<void> => {
  const { parentAgentSessionId, parentTurnId, sentByThisReply } = continues;
  const background = await db.transaction(async (tx) => {
    await lockOwnedWorkspace(tx, workspaceId, ownerId);
    const { isOwn } = await lockTaskParent(
      tx,
      parentAgentSessionId,
      workspaceId,
    );
    await lockAgent(tx, agentId);
    await requireContinuable(
      tx,
      { ...continues, agentSessionId, agentId, workspaceId },
      { forUpdate: true },
    );
    if (!isOwn) {
      // why: nobody waits for what an earlier reply left here when it was cut off, and it would hold this one up
      await removeWaitingRequests(
        tx,
        agentSessionId,
        null,
        notInArray(agentSessionInboxTable.id, [...sentByThisReply]),
      );
    }
    await appendEntry(tx, {
      agentSessionId,
      id: messageId,
      kind: "user",
      delivery: "steer",
      parts: [{ type: "text", text }],
      parentTurnId,
      parentToolCallId: toolCallId,
    });
    return isOwn;
  });
  // why: the Turn it was sent to may have ended just before it was saved
  if (background) inboxChanged({ agentSessionId, workspaceId });
};

export const delegatedRequestState = async (
  agentSessionId: string,
  messageId: string,
): Promise<{ state: InboxRow["state"] | undefined; isNext: boolean }> => {
  const rows = await db
    .select()
    .from(agentSessionInboxTable)
    .where(
      and(
        eq(agentSessionInboxTable.agentSessionId, agentSessionId),
        isNotNull(agentSessionInboxTable.parentToolCallId),
      ),
    )
    .orderBy(agentSessionInboxTable.position);
  return {
    state: rows.find(({ id }) => id === messageId)?.state,
    isNext: rows.find(({ state }) => state === "waiting")?.id === messageId,
  };
};

const lockDelegatedSession = async (
  tx: FollowUpTx,
  { agentSessionId, workspaceId }: DelegatedSessionRef,
) => {
  await tx
    .select({ id: workspaceTable.id })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .for("share");
  const where = and(
    eq(agentSessionTable.id, agentSessionId),
    eq(agentSessionTable.workspaceId, workspaceId),
  );
  const [stored] = await tx
    .select({ parentAgentSessionId: agentSessionTable.parentAgentSessionId })
    .from(agentSessionTable)
    .where(where);
  const parentAgentSessionId = stored?.parentAgentSessionId;
  if (!parentAgentSessionId) return undefined;
  await tx
    .select({ id: agentSessionTable.id })
    .from(agentSessionTable)
    .where(eq(agentSessionTable.id, parentAgentSessionId))
    .for("update");
  const [session] = await tx
    .select({
      status: agentSessionTable.status,
      runClaim: agentSessionTable.runClaim,
      runHeartbeatAt: agentSessionTable.runHeartbeatAt,
    })
    .from(agentSessionTable)
    .where(where)
    .for("update");
  return session && { ...session, parentAgentSessionId };
};

const endWaitingRequests = async (
  tx: FollowUpTx,
  ref: DelegatedSessionRef,
  parentAgentSessionId: string,
  end: { status: "failed" | "cancelled"; failure?: string },
): Promise<void> => {
  const { agentSessionId, workspaceId } = ref;
  const removed = await removeWaitingRequests(tx, agentSessionId, null);
  const [first] = removed;
  if (!first) return;
  const names = await loadTaskResultAgentNames(tx, [agentSessionId]);
  const result: { outcome: TaskResultOutcome; text: string } =
    taskResultForSessionEnd({
      ...end,
      reply: undefined,
      agentName: names.get(agentSessionId) ?? "the delegated Agent",
    });
  await appendTaskResult(tx, {
    ...result,
    parentAgentSessionId,
    workspaceId,
    id: first.id,
    agentSessionId,
    requests: removed.flatMap(taskRequestOf),
  });
};

// why: the Inbox is emptied first, so whatever the cancel meets, no request is left to start the task again
export const stopDelegatedSession = async (
  ref: DelegatedSessionRef,
): Promise<void> => {
  const { agentSessionId, workspaceId } = ref;
  await transactionWithFollowUp(db, async (tx) => {
    const session = await lockDelegatedSession(tx, ref);
    if (!session) return;
    if (agentSessionRunIsLive(session)) {
      // why: the running Turn's own result names them
      await removeWaitingRequests(tx, agentSessionId, session.runClaim);
      return;
    }
    await endWaitingRequests(tx, ref, session.parentAgentSessionId, {
      status: "cancelled",
    });
  });
  runRegistry.cancelPending(agentSessionId, workspaceId);
  await cancelRun(agentSessionId, { workspaceId });
};

// why: what stops it now would stop it at every retry, so the parent is told instead
export const refuseWaitingRequests = async (
  ref: DelegatedSessionRef,
  failure: string,
): Promise<void> =>
  transactionWithFollowUp(db, async (tx) => {
    const session = await lockDelegatedSession(tx, ref);
    if (!session || agentSessionRunIsLive(session)) return;
    await endWaitingRequests(tx, ref, session.parentAgentSessionId, {
      status: "failed",
      failure,
    });
  });

// why: a Trigger run or A2A Session starts its own late requests, so one left after it ended is never done
export const removeAbandonedRequests = async (
  ref: DelegatedSessionRef,
): Promise<void> =>
  transactionWithFollowUp(db, async (tx) => {
    const session = await lockDelegatedSession(tx, ref);
    if (!session || agentSessionRunIsLive(session)) return;
    const [waiting] = await tx
      .select({ id: agentSessionTable.id })
      .from(agentSessionTable)
      .where(
        and(
          eq(agentSessionTable.id, session.parentAgentSessionId),
          liveAgentSessionRun(),
        ),
      );
    if (!waiting) await removeWaitingRequests(tx, ref.agentSessionId, null);
  });

export const removeDelegatedRequest = async (
  ref: DelegatedSessionRef,
  messageId: string,
): Promise<void> =>
  transactionWithFollowUp(db, async (tx) => {
    const session = await lockDelegatedSession(tx, ref);
    if (!session) return;
    await removeWaitingRequests(
      tx,
      ref.agentSessionId,
      agentSessionRunIsLive(session) ? session.runClaim : null,
      eq(agentSessionInboxTable.id, messageId),
    );
  });
