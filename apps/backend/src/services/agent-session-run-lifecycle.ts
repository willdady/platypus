import { and, eq } from "drizzle-orm";
import { db, type Tx } from "../index.ts";
import {
  afterCommit,
  transactionWithFollowUp,
  type FollowUpTx,
} from "../db/transaction.ts";
import {
  agent as agentTable,
  agentSession as agentSessionTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import { ConflictError, isUniqueViolation } from "../errors.ts";
import { logger } from "../logger.ts";
import {
  notLiveAgentSessionRun,
  RUN_HEARTBEAT_INTERVAL_MS,
} from "../runs/agent-session-run-heartbeat.ts";
import { runRegistry } from "../runs/run-registry.ts";
import type { RunStats, RunStatus } from "../runs/types.ts";
import type { PlatypusUIMessage } from "../types.ts";
import { endTurnIn, turnEnded } from "./a2a-task-lifecycle.ts";
import { isA2aAgentSession } from "./a2a-task-state.ts";
import { AGENT_SESSION_BUSY_MESSAGE } from "./agent-session-messages.ts";
import {
  AGENT_SESSION_AGENT_ARCHIVED_MESSAGE,
  AGENT_SESSION_AGENT_DETACHED_MESSAGE,
  agentSessionAgentState,
} from "./agent-session-write-guard.ts";
import { kickNextInboxTurn } from "./next-turn-kick.ts";
import { isOwnInboxSession } from "./own-inbox-session.ts";
import { resolveScoped } from "./scoped-resource.ts";
import {
  insertTaskResultInboxEntry,
  taskResultForSessionEnd,
} from "./task-result.ts";

// why: rolls back the write it is thrown in, the reply message with it
class LostClaimError extends Error {}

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
  memorySnapshot?: string;
  // why: the message this run answers; it must exist once onClaimed returns
  leafId: string | null;
  // why: a regenerate that writes no reply puts back the leaf it moved
  restoresLeaf: boolean;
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
  taskParent?: TaskParent;
  leafBefore?: string | null;
};

class SessionRun {
  private readonly held: HeldRun;
  private heartbeat?: ReturnType<typeof setInterval>;
  private lost = false;
  private replyWritten = false;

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
      if (reply) this.replyWritten = true;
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
    // why: takes the Workspace lock before any Session row, as a transfer and a delete do
    const taskParent =
      ending && followsUp ? await this.taskResultParent(tx) : undefined;
    await reply?.write(tx);
    await this.updateHeld(tx, {
      status:
        taskParent && ending?.stoppedByShutdown && status === "cancelled"
          ? "failed"
          : status,
      ...(reply
        ? { activeLeafId: reply.id }
        : ending
          ? this.restoredLeaf()
          : {}),
      updatedAt: new Date(),
    });
    if (!ending || !followsUp) return;
    const { agentSessionId, isA2a, turnId } = this.held;
    if (isA2a && turnId) await endTurnIn(tx, agentSessionId, turnId, status);
    if (taskParent) await this.saveTaskResult(tx, taskParent, ending);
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
    return workspace?.ownerId === ownerId ? taskParent : undefined;
  }

  private async saveTaskResult(
    tx: FollowUpTx,
    parent: TaskParent,
    ending: SessionRunEnding,
  ): Promise<void> {
    const { agentSessionId, workspaceId } = this.held;
    const result = taskResultForSessionEnd({
      status: ending.status,
      reply: ending.messages.findLast(
        (message) => message.role === "assistant",
      ),
      failure: ending.error?.message,
      truncatedByTokenLimit: ending.stats?.truncatedByTokenLimit === true,
      stoppedAtStepLimit: ending.stats?.stoppedAtStepLimit === true,
      agentName: parent.agentName,
      stopping: ending.stoppedByShutdown,
    });
    const saved = await insertTaskResultInboxEntry(tx, {
      parentAgentSessionId: parent.agentSessionId,
      workspaceId,
      taskAgentSessionId: agentSessionId,
      outcome: result.outcome,
      text: result.text,
    });
    if (!saved) return;
    // why: the result may start an automatic Turn, but only after its transaction commits
    afterCommit(tx, () =>
      kickNextInboxTurn({ agentSessionId: parent.agentSessionId, workspaceId }),
    );
  }

  private announceEnd(status: RunStatus): void {
    const { agentSessionId, workspaceId, turnId, isA2a, isOwn } = this.held;
    if (isA2a) void turnEnded({ agentSessionId, turnId, status });
    // why: the kick is deferred until this run unregisters, or the next Turn is refused as already running
    if (isOwn) kickNextInboxTurn({ agentSessionId, workspaceId });
  }

  private restoredLeaf(): { activeLeafId?: string } {
    const { leafBefore } = this.held;
    return this.replyWritten || !leafBefore ? {} : { activeLeafId: leafBefore };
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

const lockTaskParent = async (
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
    .for("share")
    .limit(1);
  if (!parentSession) {
    throw new ConflictError(
      "The Session that delegated this task no longer exists",
    );
  }
  // why: archive and detach take FOR UPDATE on the parent Agent, matching a Turn's claim lock
  await tx
    .select({ id: agentTable.id })
    .from(agentTable)
    .where(eq(agentTable.id, parentSession.agentId))
    .for("share");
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

  const held = await db.transaction(async (tx): Promise<HeldRun> => {
    // why: a Workspace transfer waits on this lock, so a turn is cancelled by it or sees the new Owner
    const [owned] = await tx
      .select({ id: workspaceTable.id })
      .from(workspaceTable)
      .where(
        and(
          eq(workspaceTable.id, workspaceId),
          eq(workspaceTable.ownerId, input.ownerId),
        ),
      )
      .for("share");
    if (!owned) {
      throw new ConflictError("This Workspace has been transferred");
    }
    const parentAgentSessionId =
      newAgentSession && "parentAgentSessionId" in newAgentSession
        ? newAgentSession.parentAgentSessionId
        : undefined;
    const parent = parentAgentSessionId
      ? await lockTaskParent(tx, parentAgentSessionId, workspaceId)
      : undefined;
    // why: archive takes FOR UPDATE on the Agent, so the claim either sees it archived or blocks the archive
    await tx
      .select({ id: agentTable.id })
      .from(agentTable)
      .where(eq(agentTable.id, agentId))
      .for("share");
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
    await input.onClaimed(tx, { activeLeafId: existing?.activeLeafId ?? null });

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

    const binding = existing ?? newAgentSession ?? {};
    return {
      workspaceId,
      ownerId: input.ownerId,
      agentSessionId,
      claimToken: input.claimToken,
      turnId: input.turnId,
      onLost: input.onLost,
      isA2a: isA2aAgentSession(binding),
      isOwn: isOwnInboxSession(binding),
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
  });
  return new SessionRun(held);
};
