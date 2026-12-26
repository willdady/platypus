import { randomUUID } from "node:crypto";
import { and, eq, ne, or } from "drizzle-orm";
import { db, type Tx } from "../../index.ts";
import {
  afterCommit,
  transactionWithFollowUp,
  type FollowUpTx,
} from "../../db/transaction.ts";
import {
  agent as agentTable,
  agentSession as agentSessionTable,
  agentSessionMessage,
  workspace as workspaceTable,
} from "../../db/schema.ts";
import { resolveScoped } from "../../services/scoped-resource.ts";
import { ConflictError, isUniqueViolation } from "../../errors.ts";
import { logger } from "../../logger.ts";
import {
  AGENT_SESSION_BUSY_MESSAGE,
  stillAwaits,
} from "../../services/agent-session-messages.ts";
import {
  deliveredInboxEntryIdsFromParts,
  markInboxEntriesDelivered,
  rewriteSteeringPartsForStorage,
} from "../../services/steering-message.ts";
import {
  insertTaskResultInboxEntry,
  taskResultForSessionEnd,
} from "../../services/task-result.ts";
import { kickNextInboxTurn } from "../../services/next-turn-kick.ts";
import { isOwnInboxSession } from "../../services/own-inbox-session.ts";
import {
  agentSessionAgentState,
  AGENT_SESSION_AGENT_ARCHIVED_MESSAGE,
  AGENT_SESSION_AGENT_DETACHED_MESSAGE,
} from "../../services/agent-session-write-guard.ts";
import { afterTurn } from "../../services/agent-session-summary.ts";
import { extractFiles } from "../../storage/utils.ts";
import { storable } from "../../utils/storable.ts";
import type { PlatypusUIMessage } from "../../types.ts";
import { FlushScheduler } from "../flush-scheduler.ts";
import { runRegistry } from "../run-registry.ts";
import {
  agentSessionRunStale,
  RUN_HEARTBEAT_INTERVAL_MS,
  runHeartbeatCutoff,
} from "../agent-session-run-heartbeat.ts";
import type {
  ResolvedRunPlan,
  RunId,
  RunSink,
  RunStats,
  RunStatus,
} from "../types.ts";

// why: rolls back the write it is thrown in, the reply message with it
class LostClaimError extends Error {}

// why: "failed" is a database error, handled as before; "lost" means another run holds the Session
type WriteOutcome = "written" | "failed" | "lost";

// why: re-exported so existing importers keep using the sink module as the busy-message source
export { AGENT_SESSION_BUSY_MESSAGE };

export type AgentSessionSinkEnding = {
  messages: PlatypusUIMessage[];
  error?: Error;
  stats?: RunStats;
};

export type AgentSessionSinkParams = {
  orgId: string;
  workspaceId: string;
  ownerId: string;
  message?: PlatypusUIMessage;
  parentId: string | null;
  answered?: PlatypusUIMessage[];
  newAgentSession?:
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
  // why: the Agent is fixed before a reply exists, so a turn that fails before resolving still keeps it
  agentId?: string;
  // why: a background delegated task saves its result to its parent Session in the transaction that ends it
  taskResultAgentName?: string;
  onEnded?: (status: RunStatus) => void;
  onEnding?: (
    tx: FollowUpTx,
    status: RunStatus,
    ending?: AgentSessionSinkEnding,
  ) => Promise<unknown>;
  onClaimed?: (
    tx: Tx,
    claimed: { activeLeafId: string | null },
  ) => Promise<void>;
  // why: a lost-claim cancel must name the turn so a newer turn reusing the run id is not aborted
  turnId?: string;
  // why: resource release (e.g. the in-process A2A slot) is independent of the terminal status report and must run on every exit, including a lost claim
  onRelease?: () => void;
  flushIntervalMs?: number;
};

export class AgentSessionSink implements RunSink {
  private plan?: ResolvedRunPlan;
  private latestMessages: PlatypusUIMessage[] = [];
  private flusher?: FlushScheduler;
  private runId = "";
  private readonly params: AgentSessionSinkParams;
  private readonly answeredId: string | null;
  private leafBefore?: string | null;
  private replyWritten = false;
  private claimed = false;
  // why: a turn id can't fence, a regenerate reuses it
  readonly claimToken = randomUUID();
  private lost = false;
  private released = false;
  private heartbeat?: ReturnType<typeof setInterval>;

  constructor(params: AgentSessionSinkParams) {
    this.params = params;
    this.answeredId = params.message?.id ?? params.parentId;
  }

  async onStart(ctx: {
    runId: RunId;
    messages: PlatypusUIMessage[];
    memorySnapshot?: string;
  }): Promise<void> {
    this.runId = ctx.runId;
    this.latestMessages = ctx.messages;
    const { workspaceId, parentId } = this.params;
    const message =
      this.params.message && (await this.storeFiles(this.params.message));
    const turnAgentId =
      this.params.agentId ?? this.params.newAgentSession?.agentId;
    if (!turnAgentId) throw new ConflictError("Agent not found");

    await db.transaction(async (tx) => {
      // why: a Workspace transfer waits on this lock, so a turn is cancelled by it or sees the new Owner
      const [owned] = await tx
        .select({ id: workspaceTable.id })
        .from(workspaceTable)
        .where(
          and(
            eq(workspaceTable.id, workspaceId),
            eq(workspaceTable.ownerId, this.params.ownerId),
          ),
        )
        .for("share");
      if (!owned) {
        throw new ConflictError("This Workspace has been transferred");
      }
      const creating = this.params.newAgentSession;
      const parentAgentSessionId =
        creating && "parentAgentSessionId" in creating
          ? creating.parentAgentSessionId
          : undefined;
      if (parentAgentSessionId) {
        // why: delete takes FOR UPDATE on the parent Session, so starting a Task either sees it gone or blocks the delete
        const [parentSession] = await tx
          .select({
            id: agentSessionTable.id,
            agentId: agentSessionTable.agentId,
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
      }
      // why: archive takes FOR UPDATE on the Agent, so the claim either sees it archived or blocks the archive
      await tx
        .select({ id: agentTable.id })
        .from(agentTable)
        .where(eq(agentTable.id, turnAgentId))
        .for("share");
      const found = await resolveScoped(tx, "agent", turnAgentId, {
        orgId: this.params.orgId,
        workspaceId,
      });
      if (!found) throw new ConflictError("Agent not found");
      const now = new Date();
      const running = {
        status: "running" as const,
        memorySnapshot: ctx.memorySnapshot ?? null,
        lastTurnAt: now,
        runHeartbeatAt: now,
        runClaim: this.claimToken,
        updatedAt: now,
      };
      const updated = await tx
        .update(agentSessionTable)
        .set(running)
        .where(
          and(
            eq(agentSessionTable.id, ctx.runId),
            eq(agentSessionTable.workspaceId, workspaceId),
            eq(agentSessionTable.agentId, turnAgentId),
            or(
              ne(agentSessionTable.status, "running"),
              agentSessionRunStale(runHeartbeatCutoff(now.getTime())),
            ),
          ),
        )
        .returning({
          id: agentSessionTable.id,
          activeLeafId: agentSessionTable.activeLeafId,
        });
      if (!message) this.leafBefore = updated[0]?.activeLeafId;
      // why: captured before this turn replaces it, so a caller can detect a race
      const activeLeafId = updated[0]?.activeLeafId ?? null;

      if (updated.length === 0) {
        try {
          await tx.insert(agentSessionTable).values({
            id: ctx.runId,
            workspaceId,
            createdAt: new Date(),
            ...this.params.newAgentSession,
            agentId: turnAgentId,
            ...running,
          });
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
          throw new ConflictError(AGENT_SESSION_BUSY_MESSAGE);
        }
      }

      if (message) {
        await tx.insert(agentSessionMessage).values({
          agentSessionId: ctx.runId,
          id: message.id,
          parentId,
          role: "user",
          parts: storable(message.parts),
        });
      }

      for (const answered of this.params.answered ?? []) {
        const [stored] = await tx
          .select({ parts: agentSessionMessage.parts })
          .from(agentSessionMessage)
          .where(
            and(
              eq(agentSessionMessage.agentSessionId, ctx.runId),
              eq(agentSessionMessage.id, answered.id),
            ),
          );
        if (!stored || !stillAwaits(stored.parts, answered)) {
          if (answered.id === this.answeredId) {
            throw new ConflictError(
              "This reply's approvals have already been answered",
            );
          }
          continue;
        }
        await tx
          .update(agentSessionMessage)
          .set({ parts: storable(answered.parts) })
          .where(
            and(
              eq(agentSessionMessage.agentSessionId, ctx.runId),
              eq(agentSessionMessage.id, answered.id),
            ),
          );
      }

      // why: the turn holds the claim it just set in this transaction, so the leaf needs no second fence
      await tx
        .update(agentSessionTable)
        .set({ activeLeafId: this.answeredId })
        .where(
          and(
            eq(agentSessionTable.id, ctx.runId),
            eq(agentSessionTable.workspaceId, workspaceId),
          ),
        );

      await this.params.onClaimed?.(tx, { activeLeafId });
    });
    this.claimed = true;
    this.startHeartbeat();
  }

  private startHeartbeat(): void {
    this.heartbeat = setInterval(
      () => void this.beat(),
      RUN_HEARTBEAT_INTERVAL_MS,
    );
    this.heartbeat.unref();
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
        { error, agentSessionId: this.runId },
        "Error writing the run heartbeat",
      );
    }
  }

  private holdsClaim() {
    return and(
      eq(agentSessionTable.id, this.runId),
      eq(agentSessionTable.workspaceId, this.params.workspaceId),
      eq(agentSessionTable.runClaim, this.claimToken),
    );
  }

  private async updateHeldAgentSession(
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
    logger.warn(
      { agentSessionId: this.runId },
      "Run lost its Session's claim; stopping it without writing",
    );
    runRegistry.cancel(this.runId, { turnId: this.params.turnId });
    this.releaseHeld();
  }

  // why: release is idempotent and must happen on every exit, even when the terminal report is skipped because the claim was lost
  private releaseHeld(): void {
    if (this.released) return;
    this.released = true;
    this.params.onRelease?.();
  }

  onResolved(ctx: { runId: RunId; plan: ResolvedRunPlan }): Promise<void> {
    this.plan = ctx.plan;

    this.flusher = new FlushScheduler(async () => {
      await this.writeRow({
        status: "running",
        messages: this.latestMessages,
      });
    }, this.params.flushIntervalMs);

    return Promise.resolve();
  }

  onProgress(ctx: {
    runId: RunId;
    messages: PlatypusUIMessage[];
    stats: RunStats;
  }): Promise<void> {
    this.latestMessages = ctx.messages;
    this.flusher?.bump();
    return Promise.resolve();
  }

  private async flushReply(messages: PlatypusUIMessage[]): Promise<void> {
    this.latestMessages = messages;
    await this.flusher?.flush();
  }

  async onOutput(ctx: {
    runId: RunId;
    messages: PlatypusUIMessage[];
  }): Promise<void> {
    await this.flushReply(ctx.messages);
  }

  async onSteeringDelivered(ctx: {
    runId: RunId;
    messages: PlatypusUIMessage[];
  }): Promise<void> {
    await this.flushReply(ctx.messages);
  }

  async onFinish(ctx: {
    runId: RunId;
    status: RunStatus;
    messages: PlatypusUIMessage[];
    stats: RunStats;
    error?: Error;
    stoppedByShutdown?: boolean;
  }): Promise<void> {
    try {
      if (!this.claimed) return;
      clearInterval(this.heartbeat);
      await this.flusher?.dispose();
      this.flusher = undefined;

      if (this.lost) return;

      const stoppedByShutdown = ctx.stoppedByShutdown ?? false;
      let status = ctx.status;
      let outcome: WriteOutcome = "failed";
      if (this.plan) {
        this.latestMessages = ctx.messages;
        outcome = await this.writeRow({
          status: ctx.status,
          messages: ctx.messages,
          ending: true,
          stoppedByShutdown,
          ...(ctx.error ? { error: ctx.error } : {}),
          stats: ctx.stats,
        });
        if (outcome === "failed") status = "failed";
      }
      if (outcome === "lost") return;
      if (
        outcome === "failed" &&
        (await this.writeStatus(
          status,
          {
            messages: ctx.messages,
            ...(ctx.error ? { error: ctx.error } : {}),
            stats: ctx.stats,
          },
          stoppedByShutdown,
        )) === "lost"
      ) {
        return;
      }
      const written = outcome === "written";

      if (written && this.plan && !this.skipsTranscriptSummary) {
        this.scheduleTranscriptSummary();
      }

      this.params.onEnded?.(status);
    } finally {
      this.releaseHeld();
    }
  }

  private get skipsTranscriptSummary(): boolean {
    return (
      !!this.params.newAgentSession &&
      ("triggerRunId" in this.params.newAgentSession ||
        "parentAgentSessionId" in this.params.newAgentSession)
    );
  }

  private taskResultParentSessionId(): string | undefined {
    if (!this.params.taskResultAgentName) return undefined;
    const created = this.params.newAgentSession;
    return created && "parentAgentSessionId" in created
      ? created.parentAgentSessionId
      : undefined;
  }

  private async deliversTaskResult(tx: FollowUpTx): Promise<boolean> {
    const parentAgentSessionId = this.taskResultParentSessionId();
    if (!parentAgentSessionId || !this.params.taskResultAgentName) {
      return false;
    }
    // why: a Workspace transfer or delete takes its lock first, so this cannot deadlock with either
    const [workspace] = await tx
      .select({ ownerId: workspaceTable.ownerId })
      .from(workspaceTable)
      .where(eq(workspaceTable.id, this.params.workspaceId))
      .for("share");
    if (!workspace) return false;
    const [parent] = await tx
      .select({
        triggerRunId: agentSessionTable.triggerRunId,
        a2aEndpointId: agentSessionTable.a2aEndpointId,
        parentAgentSessionId: agentSessionTable.parentAgentSessionId,
      })
      .from(agentSessionTable)
      .where(
        and(
          eq(agentSessionTable.id, parentAgentSessionId),
          eq(agentSessionTable.workspaceId, this.params.workspaceId),
        ),
      )
      .limit(1);
    const ownParent = !!parent && isOwnInboxSession(parent);
    // why: a transferred Workspace stops the task without delivering a result to its new Owner
    return ownParent && workspace.ownerId === this.params.ownerId;
  }

  private endingStatus(
    status: RunStatus,
    deliverTaskResult: boolean,
    stoppedByShutdown: boolean,
  ): RunStatus {
    return deliverTaskResult && stoppedByShutdown && status === "cancelled"
      ? "failed"
      : status;
  }

  private async runEnding(
    tx: FollowUpTx,
    status: RunStatus,
    ending: AgentSessionSinkEnding | undefined,
    deliverTaskResult: boolean,
    stoppedByShutdown: boolean,
  ): Promise<void> {
    await this.params.onEnding?.(tx, status, ending);
    const parentAgentSessionId = this.taskResultParentSessionId();
    const agentName = this.params.taskResultAgentName;
    if (!deliverTaskResult || !parentAgentSessionId || !agentName) return;
    const reply = [...(ending?.messages ?? [])]
      .reverse()
      .find((message) => message.role === "assistant");
    const result = taskResultForSessionEnd({
      status,
      reply,
      failure: ending?.error?.message,
      truncatedByTokenLimit: ending?.stats?.truncatedByTokenLimit === true,
      stoppedAtStepLimit: ending?.stats?.stoppedAtStepLimit === true,
      agentName,
      stopping: stoppedByShutdown,
    });
    const saved = await insertTaskResultInboxEntry(tx, {
      parentAgentSessionId,
      workspaceId: this.params.workspaceId,
      taskAgentSessionId: this.runId,
      outcome: result.outcome,
      text: result.text,
    });
    if (saved) {
      // why: the result may start an automatic Turn, but only after its transaction commits
      afterCommit(tx, () =>
        kickNextInboxTurn({
          agentSessionId: parentAgentSessionId,
          workspaceId: this.params.workspaceId,
        }),
      );
    }
  }

  private async writeStatus(
    status: RunStatus,
    ending?: AgentSessionSinkEnding,
    stoppedByShutdown: boolean = false,
  ): Promise<"ended" | "lost"> {
    const write = async (tx: FollowUpTx, recordEnd: boolean) => {
      const deliverTaskResult = recordEnd
        ? await this.deliversTaskResult(tx)
        : false;
      const storedStatus = this.endingStatus(
        status,
        recordEnd && deliverTaskResult,
        stoppedByShutdown,
      );
      await this.updateHeldAgentSession(tx, {
        status: storedStatus,
        ...this.restoredLeaf(),
        updatedAt: new Date(),
      });
      if (recordEnd) {
        await this.runEnding(
          tx,
          status,
          ending,
          deliverTaskResult,
          stoppedByShutdown,
        );
      }
    };
    try {
      await transactionWithFollowUp(db, (tx) => write(tx, true));
      return "ended";
    } catch (error) {
      if (error instanceof LostClaimError) return "lost";
      logger.error(
        { error, agentSessionId: this.runId },
        "Error writing terminal status",
      );
      const parentAgentSessionId = this.taskResultParentSessionId();
      if (parentAgentSessionId) {
        logger.error(
          { agentSessionId: this.runId, parentAgentSessionId },
          "Task result was not saved",
        );
      }
    }
    if (!this.params.onEnding && !this.taskResultParentSessionId()) {
      return "ended";
    }
    try {
      await transactionWithFollowUp(db, (tx) => write(tx, false));
    } catch (error) {
      if (error instanceof LostClaimError) return "lost";
      logger.error(
        { error, agentSessionId: this.runId },
        "Error writing terminal status",
      );
    }
    return "ended";
  }

  private restoredLeaf(): { activeLeafId?: string } {
    return this.replyWritten || !this.leafBefore
      ? {}
      : { activeLeafId: this.leafBefore };
  }

  private scheduleTranscriptSummary(): void {
    const plan = this.plan;
    if (!plan) return;
    const { resolved } = plan;
    afterTurn({
      agentSessionId: this.runId,
      orgId: this.params.orgId,
      workspaceId: this.params.workspaceId,
      path: this.latestMessages,
      contextWindow: plan.contextWindow,
      textBudgetChars: plan.textBudgetChars,
      source: { agentId: resolved.agentId },
      readOnlyToolNames: plan.readOnlyToolNames,
    });
  }

  // why: snapshots resend the data URL every flush; key by message/part too, as the storage key embeds both.
  private readonly storedFileUrls = new Map<string, string>();

  private async storeFiles(
    message: PlatypusUIMessage,
  ): Promise<PlatypusUIMessage> {
    const { orgId, workspaceId } = this.params;
    const reusable = this.reuseStoredFileUrls(message);
    const [stored] = await extractFiles([reusable], {
      orgId,
      workspaceId,
      agentSessionId: this.runId,
    });
    if (!stored) throw new Error("extractFiles returned no message");
    this.rememberStoredFileUrls(message, stored);
    return stored;
  }

  private reuseStoredFileUrls(message: PlatypusUIMessage): PlatypusUIMessage {
    return {
      ...message,
      parts: message.parts.map((part, index) => {
        if (part.type === "file" && typeof part.url === "string") {
          const cached = this.storedFileUrls.get(
            `${message.id}/${index}/${part.url}`,
          );
          if (cached) return { ...part, url: cached };
        }
        return part;
      }),
    };
  }

  private rememberStoredFileUrls(
    original: PlatypusUIMessage,
    stored: PlatypusUIMessage,
  ): void {
    original.parts.forEach((part, index) => {
      if (
        part.type !== "file" ||
        typeof part.url !== "string" ||
        !part.url.startsWith("data:")
      ) {
        return;
      }
      const out = stored.parts[index];
      if (out?.type === "file" && typeof out.url === "string") {
        this.storedFileUrls.set(`${original.id}/${index}/${part.url}`, out.url);
      }
    });
  }

  private async writeRow(args: {
    status: RunStatus;
    messages: PlatypusUIMessage[];
    ending?: boolean;
    stoppedByShutdown?: boolean;
    error?: Error;
    stats?: RunStats;
  }): Promise<WriteOutcome> {
    if (!this.plan) return "failed";
    if (this.lost) return "lost";

    const { workspaceId } = this.params;
    const last = args.messages.at(-1);

    let reply: PlatypusUIMessage | undefined;
    try {
      // why: an automatic reply with only its delivered result and no model output is not saved
      const emptyAutomatic =
        last?.role === "assistant" &&
        last.metadata?.automatic === true &&
        !last.parts.some(
          (part) =>
            part.type !== "data-task-result" &&
            part.type !== "steering-message" &&
            part.type !== "step-start",
        );
      reply =
        last?.role === "assistant" && !emptyAutomatic
          ? await this.storeFiles(last)
          : undefined;
    } catch (error) {
      logger.error(
        { error, agentSessionId: this.runId },
        "Error extracting files",
      );
      return "failed";
    }

    const dbValues = {
      status: args.status,
      ...(reply
        ? { activeLeafId: reply.id }
        : args.ending
          ? this.restoredLeaf()
          : {}),
      updatedAt: new Date(),
    };

    try {
      await transactionWithFollowUp(db, async (tx) => {
        const deliverTaskResult = args.ending
          ? await this.deliversTaskResult(tx)
          : false;
        if (reply) {
          const parts = await rewriteSteeringPartsForStorage({
            parts: reply.parts,
            agentSessionId: this.runId,
            database: tx,
          });
          const content = storable({
            parts,
            metadata: reply.metadata ?? null,
          });
          const updated = await tx
            .update(agentSessionMessage)
            .set(content)
            .where(
              and(
                eq(agentSessionMessage.agentSessionId, this.runId),
                eq(agentSessionMessage.id, reply.id),
              ),
            )
            .returning({ id: agentSessionMessage.id });
          if (updated.length === 0) {
            await tx.insert(agentSessionMessage).values({
              agentSessionId: this.runId,
              id: reply.id,
              parentId: this.answeredId,
              role: "assistant",
              ...content,
            });
          }
          await markInboxEntriesDelivered({
            database: tx,
            agentSessionId: this.runId,
            ids: deliveredInboxEntryIdsFromParts(parts),
          });
        }

        const stoppedByShutdown = args.stoppedByShutdown ?? false;
        const storedStatus = this.endingStatus(
          args.status,
          !!args.ending && deliverTaskResult,
          stoppedByShutdown,
        );
        await this.updateHeldAgentSession(tx, {
          ...dbValues,
          status: storedStatus,
        });

        if (args.ending) {
          await this.runEnding(
            tx,
            args.status,
            {
              messages: args.messages,
              ...(args.error ? { error: args.error } : {}),
              ...(args.stats ? { stats: args.stats } : {}),
            },
            deliverTaskResult,
            stoppedByShutdown,
          );
        }
      });
      if (reply) this.replyWritten = true;
      return "written";
    } catch (error) {
      if (error instanceof LostClaimError) return "lost";
      logger.error(
        { error, agentSessionId: this.runId, workspaceId },
        "Error upserting Session record",
      );
      return "failed";
    }
  }
}
