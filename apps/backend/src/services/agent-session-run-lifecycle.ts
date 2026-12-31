import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db, type Tx } from "../index.ts";
import { transactionWithFollowUp, type FollowUpTx } from "../db/transaction.ts";
import {
  a2aTask as a2aTaskTable,
  agent as agentTable,
  agentSession as agentSessionTable,
  agentSessionMessage as agentSessionMessageTable,
  agentSessionTurn as agentSessionTurnTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import { ConflictError, isUniqueViolation } from "../errors.ts";
import {
  childCausation,
  currentOriginatingTrigger,
} from "../event-causation.ts";
import { logger } from "../logger.ts";
import {
  agentSessionRunIsLive,
  agentSessionRunStale,
  notLiveAgentSessionRun,
  RUN_HEARTBEAT_INTERVAL_MS,
  runHeartbeatCutoff,
} from "../runs/agent-session-run-heartbeat.ts";
import { RunInProgressError, runRegistry } from "../runs/run-registry.ts";
import { describeSdkError } from "../runs/stream-error.ts";
import type { RunStats, RunStatus } from "../runs/types.ts";
import type { PlatypusUIMessage } from "../types.ts";
import { errorMessage } from "../utils/error-message.ts";
import { storable } from "../utils/storable.ts";
import { endTurnIn, turnEnded } from "./a2a-task-lifecycle.ts";
import {
  currentTurnId,
  isA2aAgentSession,
  turnIdForLeaf,
} from "./a2a-task-state.ts";
import {
  addTaskResult,
  inboxChanged,
  removeWaitingRequests,
} from "./agent-session-inbox.ts";
import { AGENT_SESSION_BUSY_MESSAGE } from "./agent-session-messages.ts";
import {
  AGENT_SESSION_AGENT_ARCHIVED_MESSAGE,
  AGENT_SESSION_AGENT_DETACHED_MESSAGE,
  agentSessionAgentState,
  PARENT_AGENT_SESSION_GONE_MESSAGE,
} from "./agent-session-write-guard.ts";
import {
  requireContinuable,
  type ContinuedRequest,
} from "./continue-delegated.ts";
import {
  MAX_RUNNING_DELEGATED_TASKS,
  TOO_MANY_DELEGATED_TASKS_MESSAGE,
  unfinishedDelegatedAgentSessionIds,
} from "./delegated-agent-sessions.ts";
import { isOwnInboxSession } from "./own-inbox-session.ts";
import { resolveScoped } from "./scoped-resource.ts";
import {
  loadTaskResultAgentNames,
  replyEnding,
  taskResultForSessionEnd,
} from "./task-result.ts";

// why: rolls back the write it is thrown in, the reply message with it
class LostClaimError extends Error {}

export const WORKSPACE_TRANSFERRED_MESSAGE =
  "This Workspace has been transferred";

export type NewAgentSession =
  | {
      agentId: string;
      a2aTokenId: string;
      a2aClientName: string;
      a2aEndpointId: string;
    }
  | {
      agentId: string;
      triggerRunId: string;
    }
  | {
      agentId: string;
      parentAgentSessionId: string;
    };

export type TurnOrigin = {
  // why: null for an automatic reply, which answers no message
  messageId: string | null;
  automatic?: boolean;
  parentTurnId?: string;
  parentToolCallId?: string;
};

export type ClaimSessionRunInput = {
  orgId: string;
  workspaceId: string;
  ownerId: string;
  agentSessionId: string;
  agentId: string;
  // why: a turn id can't fence, a regenerate reuses it
  claimToken: string;
  // why: a lost-claim cancel must name the turn so a newer turn reusing the run id is not aborted
  turnId?: string;
  newAgentSession?: NewAgentSession;
  // why: a parent Agent's further request to a delegated Session, which nobody else may write to
  continues?: ContinuedRequest;
  memorySnapshot?: string;
  // why: the message this run answers; it must exist once onClaimed returns
  leafId: string | null;
  // why: a regenerate that writes no reply puts back the leaf it moved
  restoresLeaf: boolean;
  turnOrigin?: TurnOrigin;
  onClaimed: (
    tx: Tx,
    claimed: { activeLeafId: string | null },
  ) => Promise<void>;
  onLost: () => void;
};

export type ReplyToSave = {
  id: string;
  write: (tx: Tx) => Promise<void>;
};

// why: undefined when the run has no reply to save
type PrepareReply = () => Promise<ReplyToSave | undefined>;

export type SessionRunEnding = {
  status: RunStatus;
  // why: the whole path, so an earlier Turn's reply is in it when this one wrote none
  messages: PlatypusUIMessage[];
  error?: Error;
  stats?: RunStats;
  stoppedByShutdown?: boolean;
};

type TaskParent = { agentSessionId: string; agentName: string };

type HeldRun = Pick<
  ClaimSessionRunInput,
  | "workspaceId"
  | "ownerId"
  | "agentSessionId"
  | "claimToken"
  | "turnId"
  | "onLost"
> & {
  // why: what a run's end owes others follows from its Session, never from the caller
  isA2a: boolean;
  isOwn: boolean;
  isDelegated: boolean;
  recordsTurn: boolean;
  taskParent?: TaskParent;
  leafBefore?: string | null;
};

const RESTARTED_ERROR = "Platypus restarted before this Turn finished";
const NOT_SAVED_ERROR = "The Turn's reply could not be saved";

// why: an A2A Task and a Trigger run are already the record of their own Session's Turn
const recordsTurns = (session: {
  triggerRunId?: string | null;
  a2aEndpointId?: string | null;
}): boolean => !session.triggerRunId && !session.a2aEndpointId;

const endRunningTurns = async (
  tx: Tx,
  agentSessionIds: string[],
  end: { status: "failed" | "cancelled"; error?: string; endedAt: Date },
): Promise<{ id: string; agentSessionId: string }[]> => {
  if (agentSessionIds.length === 0) return [];
  return tx
    .update(agentSessionTurnTable)
    .set(end)
    .where(
      and(
        inArray(agentSessionTurnTable.agentSessionId, agentSessionIds),
        eq(agentSessionTurnTable.status, "running"),
      ),
    )
    .returning({
      id: agentSessionTurnTable.id,
      agentSessionId: agentSessionTurnTable.agentSessionId,
    });
};

class SessionRun {
  private readonly held: HeldRun;
  private heartbeat?: ReturnType<typeof setInterval>;
  private lost = false;
  private savedReplyId?: string;

  constructor(held: HeldRun) {
    this.held = held;
    this.heartbeat = setInterval(
      () => void this.beat(),
      RUN_HEARTBEAT_INTERVAL_MS,
    );
    this.heartbeat.unref();
  }

  async saveProgress(prepareReply: PrepareReply): Promise<void> {
    await this.saveReply("running", prepareReply);
  }

  async end(
    ending: SessionRunEnding,
    prepareReply?: PrepareReply,
  ): Promise<"written" | "ended" | "lost"> {
    clearInterval(this.heartbeat);
    if (this.lost) return "lost";

    const saved = prepareReply
      ? await this.saveReply(ending.status, prepareReply, ending)
      : "failed";
    if (saved === "lost") return "lost";
    const status =
      saved === "failed" && prepareReply ? "failed" : ending.status;
    if (
      saved === "failed" &&
      (await this.endWithoutReply({ ...ending, status })) === "lost"
    ) {
      return "lost";
    }
    this.announceEnd(status);
    return saved === "written" ? "written" : "ended";
  }

  private async saveReply(
    status: RunStatus,
    prepareReply: PrepareReply,
    ending?: SessionRunEnding,
  ): Promise<"written" | "failed" | "lost"> {
    if (this.lost) return "lost";
    const { agentSessionId, workspaceId } = this.held;

    let reply: ReplyToSave | undefined;
    try {
      reply = await prepareReply();
    } catch (error) {
      logger.error(
        { error, agentSessionId },
        "Error preparing a reply to save",
      );
      return "failed";
    }

    try {
      await transactionWithFollowUp(db, (tx) =>
        this.writeHeld(tx, status, reply, ending, true),
      );
      if (reply) this.savedReplyId = reply.id;
      return "written";
    } catch (error) {
      if (error instanceof LostClaimError) return "lost";
      logger.error(
        { error, agentSessionId, workspaceId },
        "Error upserting Session record",
      );
      return "failed";
    }
  }

  private async endWithoutReply(
    ending: SessionRunEnding,
  ): Promise<"ended" | "lost"> {
    const { agentSessionId, isA2a, taskParent } = this.held;
    const owesFollowUp = isA2a || taskParent !== undefined;
    // why: a follow-up that cannot be saved must not leave the Session running
    for (const followsUp of owesFollowUp ? [true, false] : [true]) {
      try {
        await transactionWithFollowUp(db, (tx) =>
          this.writeHeld(tx, ending.status, undefined, ending, followsUp),
        );
        return "ended";
      } catch (error) {
        if (error instanceof LostClaimError) return "lost";
        logger.error(
          { error, agentSessionId },
          "Error writing terminal status",
        );
        if (followsUp && taskParent) {
          logger.error(
            {
              agentSessionId,
              turnId: this.held.claimToken,
              parentAgentSessionId: taskParent.agentSessionId,
            },
            "Task result was not saved",
          );
        }
      }
    }
    return "ended";
  }

  private async writeHeld(
    tx: FollowUpTx,
    status: RunStatus,
    reply: ReplyToSave | undefined,
    ending: SessionRunEnding | undefined,
    followsUp: boolean,
  ): Promise<void> {
    // why: locks the Workspace, then the parent, then this Session, as a claim, a transfer and a delete do
    const taskParent =
      ending && followsUp ? await this.taskResultParent(tx) : undefined;
    if (this.held.isDelegated) {
      // why: this Session before its Inbox, as a Stop and a new request lock them
      await tx
        .select({ id: agentSessionTable.id })
        .from(agentSessionTable)
        .where(this.holdsClaim())
        .for("update");
    }
    await reply?.write(tx);
    const savedStatus =
      taskParent && ending?.stoppedByShutdown && status === "cancelled"
        ? "failed"
        : status;
    const now = new Date();
    await this.updateHeld(tx, {
      status: savedStatus,
      ...(reply
        ? { activeLeafId: reply.id }
        : ending
          ? this.restoredLeaf()
          : {}),
      updatedAt: now,
    });
    await this.updateTurn(tx, {
      ...(reply && reply.id !== this.savedReplyId ? { replyId: reply.id } : {}),
      ...(ending ? this.turnEnd(savedStatus, ending, now) : {}),
    });
    if (!ending) return;
    const { agentSessionId, claimToken, isA2a, isDelegated, turnId } =
      this.held;
    // why: a request sent after Stop was pressed must not start the task again; a restart keeps it
    if (isDelegated && status === "cancelled" && !ending.stoppedByShutdown) {
      await removeWaitingRequests(tx, agentSessionId, claimToken);
    }
    if (!followsUp) return;
    if (isA2a && turnId) await endTurnIn(tx, agentSessionId, turnId, status);
    if (taskParent) await this.saveTaskResult(tx, taskParent, ending);
  }

  private turnEnd(
    status: RunStatus,
    { error, stats, stoppedByShutdown }: SessionRunEnding,
    endedAt: Date,
  ): Partial<typeof agentSessionTurnTable.$inferInsert> {
    const reason =
      error?.message ??
      (stoppedByShutdown
        ? RESTARTED_ERROR
        : status === "failed"
          ? NOT_SAVED_ERROR
          : null);
    return {
      status,
      endedAt,
      error: storable(reason),
      truncatedByTokenLimit: stats?.truncatedByTokenLimit === true,
      stoppedAtStepLimit: stats?.stoppedAtStepLimit === true,
      usageByModel: stats?.usageByModel ?? null,
    };
  }

  private async updateTurn(
    tx: Tx,
    values: Partial<typeof agentSessionTurnTable.$inferInsert>,
  ): Promise<void> {
    if (!this.held.recordsTurn || Object.keys(values).length === 0) return;
    const updated = await tx
      .update(agentSessionTurnTable)
      .set(values)
      .where(
        and(
          eq(agentSessionTurnTable.id, this.held.claimToken),
          eq(agentSessionTurnTable.status, "running"),
        ),
      )
      .returning({ id: agentSessionTurnTable.id });
    if (updated.length === 0) {
      throw new Error("This run's Turn record is missing or has already ended");
    }
  }

  private async taskResultParent(
    tx: FollowUpTx,
  ): Promise<TaskParent | undefined> {
    const { taskParent, workspaceId, ownerId } = this.held;
    if (!taskParent) return undefined;
    const [workspace] = await tx
      .select({ ownerId: workspaceTable.ownerId })
      .from(workspaceTable)
      .where(eq(workspaceTable.id, workspaceId))
      .for("share");
    // why: a transferred Workspace stops the task without delivering a result to its new Owner
    if (workspace?.ownerId !== ownerId) return undefined;
    await tx
      .select({ id: agentSessionTable.id })
      .from(agentSessionTable)
      .where(eq(agentSessionTable.id, taskParent.agentSessionId))
      .for("update");
    return taskParent;
  }

  private async saveTaskResult(
    tx: FollowUpTx,
    parent: TaskParent,
    ending: SessionRunEnding,
  ): Promise<void> {
    const { claimToken, workspaceId } = this.held;
    const result = taskResultForSessionEnd({
      status: ending.status,
      reply: replyEnding(ending.messages),
      failure: ending.error && describeSdkError(ending.error),
      truncatedByTokenLimit: ending.stats?.truncatedByTokenLimit === true,
      stoppedAtStepLimit: ending.stats?.stoppedAtStepLimit === true,
      agentName: parent.agentName,
      stopping: ending.stoppedByShutdown,
    });
    await addTaskResult(tx, {
      turnId: claimToken,
      workspaceId,
      outcome: result.outcome,
      text: result.text,
    });
  }

  private announceEnd(status: RunStatus): void {
    const { agentSessionId, workspaceId, turnId, isA2a, isOwn, taskParent } =
      this.held;
    if (isA2a) void turnEnded({ agentSessionId, turnId, status });
    // why: a parent that waits starts its own late requests, so only a background task's Inbox is read here
    if (isOwn || taskParent) inboxChanged({ agentSessionId, workspaceId });
  }

  private restoredLeaf(): { activeLeafId?: string } {
    const { leafBefore } = this.held;
    return this.savedReplyId || !leafBefore ? {} : { activeLeafId: leafBefore };
  }

  private async beat(): Promise<void> {
    try {
      const beaten = await db
        .update(agentSessionTable)
        .set({ runHeartbeatAt: new Date() })
        .where(this.holdsClaim())
        .returning({ id: agentSessionTable.id });
      if (beaten.length === 0) this.loseClaim();
    } catch (error) {
      logger.error(
        { error, agentSessionId: this.held.agentSessionId },
        "Error writing the run heartbeat",
      );
    }
  }

  private holdsClaim() {
    return and(
      eq(agentSessionTable.id, this.held.agentSessionId),
      eq(agentSessionTable.workspaceId, this.held.workspaceId),
      eq(agentSessionTable.runClaim, this.held.claimToken),
    );
  }

  private async updateHeld(
    tx: Tx,
    values: Partial<typeof agentSessionTable.$inferInsert>,
  ): Promise<void> {
    const updated = await tx
      .update(agentSessionTable)
      .set(values)
      .where(this.holdsClaim())
      .returning({ id: agentSessionTable.id });
    if (updated.length === 0) {
      this.loseClaim();
      throw new LostClaimError();
    }
  }

  // why: another run, or recovery, holds the Session now; anything this run writes would overwrite it
  private loseClaim(): void {
    if (this.lost) return;
    this.lost = true;
    clearInterval(this.heartbeat);
    const { agentSessionId, turnId, onLost } = this.held;
    logger.warn(
      { agentSessionId },
      "Run lost its Session's claim; stopping it without writing",
    );
    runRegistry.cancel(agentSessionId, { turnId });
    onLost();
  }
}

export type { SessionRun };

export const lockOwnedWorkspace = async (
  tx: Tx,
  workspaceId: string,
  ownerId: string,
): Promise<void> => {
  // why: a Workspace transfer waits on this lock, so a turn is cancelled by it or sees the new Owner
  const [owned] = await tx
    .select({ id: workspaceTable.id })
    .from(workspaceTable)
    .where(
      and(
        eq(workspaceTable.id, workspaceId),
        eq(workspaceTable.ownerId, ownerId),
      ),
    )
    .for("share");
  if (!owned) throw new ConflictError(WORKSPACE_TRANSFERRED_MESSAGE);
};

// why: archive takes FOR UPDATE on the Agent, so the claim either sees it archived or blocks the archive
export const lockAgent = async (tx: Tx, agentId: string): Promise<void> => {
  await tx
    .select({ id: agentTable.id })
    .from(agentTable)
    .where(eq(agentTable.id, agentId))
    .for("share");
};

export const lockTaskParent = async (
  tx: Tx,
  parentAgentSessionId: string,
  workspaceId: string,
): Promise<{ isOwn: boolean }> => {
  // why: delete takes FOR UPDATE on the parent Session, so starting a Task either sees it gone or blocks the delete
  const [parentSession] = await tx
    .select({
      agentId: agentSessionTable.agentId,
      triggerRunId: agentSessionTable.triggerRunId,
      a2aEndpointId: agentSessionTable.a2aEndpointId,
      parentAgentSessionId: agentSessionTable.parentAgentSessionId,
    })
    .from(agentSessionTable)
    .where(
      and(
        eq(agentSessionTable.id, parentAgentSessionId),
        eq(agentSessionTable.workspaceId, workspaceId),
      ),
    )
    // why: not a shared lock, which could not be raised to save a silent Turn's result while another claim shares it
    .for("update")
    .limit(1);
  if (!parentSession) {
    throw new ConflictError(PARENT_AGENT_SESSION_GONE_MESSAGE);
  }
  // why: archive and detach take FOR UPDATE on the parent Agent, matching a Turn's claim lock
  await lockAgent(tx, parentSession.agentId);
  const parentAgentState = await agentSessionAgentState(
    tx,
    { agentId: parentSession.agentId },
    workspaceId,
  );
  if (parentAgentState === "archived") {
    throw new ConflictError(AGENT_SESSION_AGENT_ARCHIVED_MESSAGE);
  }
  if (parentAgentState === "detached") {
    throw new ConflictError(AGENT_SESSION_AGENT_DETACHED_MESSAGE);
  }
  return { isOwn: isOwnInboxSession(parentSession) };
};

export const claimSessionRun = async (
  input: ClaimSessionRunInput,
): Promise<SessionRun> => {
  const { orgId, workspaceId, agentSessionId, agentId, newAgentSession } =
    input;

  const held = await transactionWithFollowUp(
    db,
    async (tx): Promise<HeldRun> => {
      await lockOwnedWorkspace(tx, workspaceId, input.ownerId);
      const [stored] = newAgentSession
        ? []
        : await tx
            .select({
              parentAgentSessionId: agentSessionTable.parentAgentSessionId,
            })
            .from(agentSessionTable)
            .where(
              and(
                eq(agentSessionTable.id, agentSessionId),
                eq(agentSessionTable.workspaceId, workspaceId),
              ),
            );
      const parentAgentSessionId =
        newAgentSession && "parentAgentSessionId" in newAgentSession
          ? newAgentSession.parentAgentSessionId
          : stored?.parentAgentSessionId;
      const parent = parentAgentSessionId
        ? await lockTaskParent(tx, parentAgentSessionId, workspaceId)
        : undefined;
      await lockAgent(tx, agentId);
      if (input.continues) {
        const { working } = await requireContinuable(
          tx,
          { ...input.continues, agentSessionId, agentId, workspaceId },
          { forUpdate: true },
        );
        if (working) throw new RunInProgressError(AGENT_SESSION_BUSY_MESSAGE);
      }
      // why: counted under the parent's lock, so parallel calls can't all pass; an accepted request was already promised to the parent
      if (parentAgentSessionId && !input.continues?.accepted) {
        const unfinished = await unfinishedDelegatedAgentSessionIds(
          tx,
          parentAgentSessionId,
          workspaceId,
        );
        if (unfinished.length >= MAX_RUNNING_DELEGATED_TASKS) {
          throw new ConflictError(TOO_MANY_DELEGATED_TASKS_MESSAGE);
        }
      }
      const found = await resolveScoped(tx, "agent", agentId, {
        orgId,
        workspaceId,
      });
      if (!found) throw new ConflictError("Agent not found");

      const now = new Date();
      const running = {
        status: "running" as const,
        memorySnapshot: input.memorySnapshot ?? null,
        lastTurnAt: now,
        runHeartbeatAt: now,
        runClaim: input.claimToken,
        updatedAt: now,
      };
      const updated = await tx
        .update(agentSessionTable)
        .set(running)
        .where(
          and(
            eq(agentSessionTable.id, agentSessionId),
            eq(agentSessionTable.workspaceId, workspaceId),
            eq(agentSessionTable.agentId, agentId),
            notLiveAgentSessionRun(now.getTime()),
          ),
        )
        .returning({
          activeLeafId: agentSessionTable.activeLeafId,
          triggerRunId: agentSessionTable.triggerRunId,
          a2aEndpointId: agentSessionTable.a2aEndpointId,
          parentAgentSessionId: agentSessionTable.parentAgentSessionId,
        });
      // why: undefined when no row was claimed, so the Session is created here
      const existing = updated.at(0);
      if (!existing) {
        try {
          await tx.insert(agentSessionTable).values({
            id: agentSessionId,
            workspaceId,
            createdAt: new Date(),
            ...newAgentSession,
            agentId,
            ...running,
          });
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
          throw new ConflictError(AGENT_SESSION_BUSY_MESSAGE);
        }
      }

      // why: captured before this turn replaces it, so a caller can detect a race
      await input.onClaimed(tx, {
        activeLeafId: existing?.activeLeafId ?? null,
      });

      // why: the turn holds the claim it just set in this transaction, so the leaf needs no second fence
      await tx
        .update(agentSessionTable)
        .set({ activeLeafId: input.leafId })
        .where(
          and(
            eq(agentSessionTable.id, agentSessionId),
            eq(agentSessionTable.workspaceId, workspaceId),
          ),
        );

      const binding: {
        triggerRunId?: string | null;
        a2aEndpointId?: string | null;
        parentAgentSessionId?: string | null;
      } = existing ?? newAgentSession ?? {};
      const recordsTurn = recordsTurns(binding);
      if (recordsTurn) {
        // why: a silent run whose Session this claim takes over never ends its own Turn
        await endSilentTurns(tx, workspaceId, now, [
          { id: agentSessionId, activeLeafId: existing?.activeLeafId ?? null },
        ]);
        const { turnOrigin } = input;
        const delegatedBy = binding.parentAgentSessionId ?? null;
        await tx.insert(agentSessionTurnTable).values({
          id: input.claimToken,
          agentSessionId,
          messageId: turnOrigin ? turnOrigin.messageId : input.leafId,
          requestedBy: delegatedBy
            ? "agent"
            : turnOrigin?.automatic
              ? "automatic"
              : "user",
          parentAgentSessionId: delegatedBy,
          parentTurnId: turnOrigin?.parentTurnId,
          parentToolCallId: turnOrigin?.parentToolCallId,
          // why: the chain the Drive will run under, which is not the one this claim is made under
          causingAgentIds: delegatedBy
            ? [...childCausation(agentId)]
            : [agentId],
          originatingTriggerId: currentOriginatingTrigger(),
          status: "running",
          startedAt: now,
        });
      }
      return {
        workspaceId,
        ownerId: input.ownerId,
        agentSessionId,
        claimToken: input.claimToken,
        turnId: input.turnId,
        onLost: input.onLost,
        isA2a: isA2aAgentSession(binding),
        isOwn: isOwnInboxSession(binding),
        isDelegated: Boolean(binding.parentAgentSessionId),
        recordsTurn,
        ...(parentAgentSessionId && parent?.isOwn
          ? {
              taskParent: {
                agentSessionId: parentAgentSessionId,
                agentName: found.row.name,
              },
            }
          : {}),
        ...(input.restoresLeaf ? { leafBefore: existing?.activeLeafId } : {}),
      };
    },
  );
  return new SessionRun(held);
};

type RecoveredSession = { id: string; activeLeafId: string | null };

type StuckSessionCandidate = RecoveredSession & {
  workspaceId: string;
  parentAgentSessionId: string | null;
};

const loadLeafReply = async (
  tx: Tx,
  agentSessionId: string,
  activeLeafId: string | null,
): Promise<PlatypusUIMessage | undefined> => {
  if (!activeLeafId) return undefined;
  const [message] = await tx
    .select({
      id: agentSessionMessageTable.id,
      role: agentSessionMessageTable.role,
      parts: agentSessionMessageTable.parts,
    })
    .from(agentSessionMessageTable)
    .where(
      and(
        eq(agentSessionMessageTable.agentSessionId, agentSessionId),
        eq(agentSessionMessageTable.id, activeLeafId),
      ),
    )
    .limit(1);
  if (!message || message.role !== "assistant") return undefined;
  return { id: message.id, role: "assistant", parts: message.parts };
};

const endSilentTurns = async (
  tx: FollowUpTx,
  workspaceId: string,
  endedAt: Date,
  sessions: readonly RecoveredSession[],
): Promise<void> => {
  const ended = await endRunningTurns(
    tx,
    sessions.map(({ id }) => id),
    { status: "failed", error: RESTARTED_ERROR, endedAt },
  );
  if (ended.length === 0) return;
  const names = await loadTaskResultAgentNames(
    tx,
    ended.map(({ agentSessionId }) => agentSessionId),
  );
  const leaves = new Map(
    sessions.map(({ id, activeLeafId }) => [id, activeLeafId]),
  );
  for (const { id: turnId, agentSessionId } of ended) {
    const { outcome, text } = taskResultForSessionEnd({
      status: "failed",
      reply: await loadLeafReply(
        tx,
        agentSessionId,
        leaves.get(agentSessionId) ?? null,
      ),
      agentName: names.get(agentSessionId) ?? "the delegated Agent",
      restarted: true,
    });
    await addTaskResult(tx, { turnId, workspaceId, outcome, text });
  }
};

const recoverWorkspaceStuckSessions = async (
  workspaceId: string,
  candidates: readonly StuckSessionCandidate[],
  cutoff: Date,
): Promise<RecoveredSession[]> =>
  transactionWithFollowUp(db, async (tx) => {
    // why: a delete or transfer takes the Workspace first, so recovery and delete cannot cross
    const [workspace] = await tx
      .select({ id: workspaceTable.id })
      .from(workspaceTable)
      .where(eq(workspaceTable.id, workspaceId))
      .for("share")
      .limit(1);
    if (!workspace) return [];

    // why: every parent Session is locked before any delegated one, and in one order, matching a claim and a Turn ending
    await tx
      .select({ id: agentSessionTable.id })
      .from(agentSessionTable)
      .where(
        inArray(
          agentSessionTable.id,
          candidates.map(
            ({ id, parentAgentSessionId }) => parentAgentSessionId ?? id,
          ),
        ),
      )
      .orderBy(asc(agentSessionTable.id))
      .for("update");
    const updated: RecoveredSession[] = [];
    for (const candidate of candidates) {
      const [row] = await tx
        .update(agentSessionTable)
        .set({ status: "failed", runClaim: null, updatedAt: new Date() })
        .where(
          and(
            eq(agentSessionTable.id, candidate.id),
            eq(agentSessionTable.workspaceId, workspaceId),
            eq(agentSessionTable.status, "running"),
            agentSessionRunStale(cutoff),
          ),
        )
        .returning({
          id: agentSessionTable.id,
          // why: pin the recovered turn's leaf now; a new turn may claim the Session before the end is written
          activeLeafId: agentSessionTable.activeLeafId,
        });
      if (row) updated.push(row);
    }

    await endSilentTurns(tx, workspaceId, new Date(), updated);
    return updated;
  });

export const recoverStuckAgentSessions = async (): Promise<void> => {
  const cutoff = runHeartbeatCutoff();

  const candidates = await db
    .select({
      id: agentSessionTable.id,
      workspaceId: agentSessionTable.workspaceId,
      activeLeafId: agentSessionTable.activeLeafId,
      parentAgentSessionId: agentSessionTable.parentAgentSessionId,
    })
    .from(agentSessionTable)
    .where(
      and(
        eq(agentSessionTable.status, "running"),
        agentSessionRunStale(cutoff),
      ),
    )
    .orderBy(asc(agentSessionTable.workspaceId), asc(agentSessionTable.id));
  if (candidates.length === 0) return;

  const byWorkspace = new Map<string, StuckSessionCandidate[]>();
  for (const candidate of candidates) {
    const group = byWorkspace.get(candidate.workspaceId) ?? [];
    group.push(candidate);
    byWorkspace.set(candidate.workspaceId, group);
  }

  const orphaned: { id: string; activeLeafId: string | null }[] = [];
  for (const [workspaceId, group] of [...byWorkspace].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    try {
      const recovered = await recoverWorkspaceStuckSessions(
        workspaceId,
        group,
        cutoff,
      );
      orphaned.push(...recovered);
    } catch (error) {
      // why: one Workspace's failure must not stop recovery of the Workspaces after it
      logger.error(
        { workspaceId, error: errorMessage(error) },
        "Failed to recover a Workspace's stuck Sessions",
      );
    }
  }
  if (orphaned.length === 0) return;

  logger.warn(
    { count: orphaned.length, cutoff: cutoff.toISOString() },
    "Marked orphaned Sessions as failed (their run's heartbeat went stale)",
  );
  const tasks = await db
    .select({ agentSessionId: a2aTaskTable.agentSessionId })
    .from(a2aTaskTable)
    .where(
      inArray(
        a2aTaskTable.agentSessionId,
        orphaned.map(({ id }) => id),
      ),
    );
  const leafById = new Map(
    orphaned.map(({ id, activeLeafId }) => [id, activeLeafId]),
  );
  for (const agentSessionId of new Set(
    tasks.map((task) => task.agentSessionId),
  )) {
    let turnId: string | null;
    try {
      const leafId = leafById.get(agentSessionId);
      // why: null (not undefined) makes turnEnded honor the pin instead of re-reading a newer current leaf
      turnId = leafId
        ? ((await turnIdForLeaf(db, agentSessionId, leafId)) ?? null)
        : null;
    } catch (error) {
      // why: one Session's leaf lookup must not abort the rest of recovery; the missed-end sweep derives it later
      logger.error(
        { agentSessionId, error: errorMessage(error) },
        "Failed to resolve an orphaned Session's recovered turn",
      );
      continue;
    }
    // why: the A2A webhook push can be slow; keep it off the scheduler tick as the baseline fire-and-forget did
    void turnEnded({ agentSessionId, turnId, status: "failed" });
  }
};

// why: a background Task belongs to the old Owner; end it without a result so the new Owner never receives one
export const endTransferredTaskRuns = async (
  tx: Tx,
  workspaceId: string,
  now: Date,
): Promise<void> => {
  const ended = await tx
    .update(agentSessionTable)
    .set({ status: "cancelled", runClaim: null, updatedAt: now })
    .where(
      and(
        eq(agentSessionTable.workspaceId, workspaceId),
        eq(agentSessionTable.status, "running"),
        inArray(
          agentSessionTable.parentAgentSessionId,
          tx
            .select({ id: agentSessionTable.id })
            .from(agentSessionTable)
            .where(
              and(
                eq(agentSessionTable.workspaceId, workspaceId),
                isNull(agentSessionTable.triggerRunId),
                isNull(agentSessionTable.a2aEndpointId),
                isNull(agentSessionTable.parentAgentSessionId),
              ),
            ),
        ),
      ),
    )
    .returning({ id: agentSessionTable.id });
  await endRunningTurns(
    tx,
    ended.map(({ id }) => id),
    { status: "cancelled", endedAt: now },
  );
};

// why: a new Turn is about to take over the silent run's Session, so its A2A Task must end first
export const endDeadRun = async (
  agentSessionId: string,
  agentSession: Parameters<typeof agentSessionRunIsLive>[0] | undefined,
): Promise<void> => {
  if (agentSession?.status !== "running" || agentSessionRunIsLive(agentSession))
    return;
  const turnId = await currentTurnId(agentSessionId);
  if (!turnId) return;
  void turnEnded({ agentSessionId, turnId, status: "failed" });
};
