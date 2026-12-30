import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Tx } from "../../index.ts";
import { agentSessionMessage } from "../../db/schema.ts";
import {
  claimSessionRun,
  type NewAgentSession,
  type ReplyToSave,
  type SessionRun,
  type TurnOrigin,
} from "../../services/agent-session-run-lifecycle.ts";
import type { ContinuedRequest } from "../../services/continue-delegated.ts";
import { ConflictError } from "../../errors.ts";
import {
  AGENT_SESSION_BUSY_MESSAGE,
  stillAwaits,
} from "../../services/agent-session-messages.ts";
import { deliverEntriesInReply } from "../../services/agent-session-inbox.ts";
import { afterTurn } from "../../services/agent-session-summary.ts";
import { extractFiles } from "../../storage/utils.ts";
import { storable } from "../../utils/storable.ts";
import type { PlatypusUIMessage } from "../../types.ts";
import { hasOnlyDeliveredParts } from "../first-output.ts";
import { FlushScheduler } from "../flush-scheduler.ts";
import type {
  ResolvedRunPlan,
  RunId,
  RunProgress,
  RunSink,
  RunStats,
  RunStatus,
  TurnEnding,
} from "../types.ts";

// why: re-exported so existing importers keep using the sink module as the busy-message source
export { AGENT_SESSION_BUSY_MESSAGE };

export type AgentSessionWatcher = {
  // why: runs once the claim has committed, with the id of the Turn's record
  onStarted: (turnRecordId: string) => void;
  onProgress?: (progress: RunProgress) => void;
  // why: runs once the end is saved
  onEnded: (ending: TurnEnding) => void;
};

export type AgentSessionSinkParams = {
  orgId: string;
  workspaceId: string;
  ownerId: string;
  message?: PlatypusUIMessage;
  parentId: string | null;
  answered?: PlatypusUIMessage[];
  newAgentSession?: NewAgentSession;
  continues?: ContinuedRequest;
  // why: the Agent is fixed before a reply exists, so a turn that fails before resolving still keeps it
  agentId?: string;
  onClaimed?: (
    tx: Tx,
    claimed: { activeLeafId: string | null },
  ) => Promise<void>;
  watcher?: AgentSessionWatcher;
  turnId?: string;
  turnOrigin?: TurnOrigin;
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
  private run?: SessionRun;
  // why: the Inbox is steered under this token, which it needs before the claim is made
  readonly claimToken = randomUUID();
  private released = false;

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
    const { orgId, workspaceId, ownerId, turnId, newAgentSession } =
      this.params;
    const message =
      this.params.message && (await this.storeFiles(this.params.message));
    const agentId = this.params.agentId ?? newAgentSession?.agentId;
    if (!agentId) throw new ConflictError("Agent not found");

    this.run = await claimSessionRun({
      orgId,
      workspaceId,
      ownerId,
      agentSessionId: ctx.runId,
      agentId,
      claimToken: this.claimToken,
      turnId,
      newAgentSession,
      continues: this.params.continues,
      memorySnapshot: ctx.memorySnapshot,
      leafId: this.answeredId,
      restoresLeaf: !message,
      turnOrigin: this.params.turnOrigin,
      onClaimed: async (tx, claimed) => {
        await this.writeAnsweredMessages(tx, message);
        await this.params.onClaimed?.(tx, claimed);
      },
      onLost: () => this.releaseHeld(),
    });
    this.params.watcher?.onStarted(this.claimToken);
  }

  private async writeAnsweredMessages(
    tx: Tx,
    message: PlatypusUIMessage | undefined,
  ): Promise<void> {
    if (message) {
      await tx.insert(agentSessionMessage).values({
        agentSessionId: this.runId,
        id: message.id,
        parentId: this.params.parentId,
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
            eq(agentSessionMessage.agentSessionId, this.runId),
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
            eq(agentSessionMessage.agentSessionId, this.runId),
            eq(agentSessionMessage.id, answered.id),
          ),
        );
    }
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
      await this.run?.saveProgress(() =>
        this.prepareReply(this.latestMessages),
      );
    }, this.params.flushIntervalMs);

    return Promise.resolve();
  }

  onProgress(ctx: RunProgress): Promise<void> {
    this.latestMessages = ctx.messages;
    // why: a run ended by a stop can still hand over output, after its watcher was told the end
    if (!this.released) this.params.watcher?.onProgress?.(ctx);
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
      if (!this.run) return;
      await this.flusher?.dispose();
      this.flusher = undefined;

      if (this.plan) this.latestMessages = ctx.messages;
      const ended = await this.run.end(
        ctx,
        this.plan ? () => this.prepareReply(ctx.messages) : undefined,
      );

      if (ended === "written" && !this.skipsTranscriptSummary) {
        this.scheduleTranscriptSummary();
      }
    } finally {
      this.releaseHeld();
      this.params.watcher?.onEnded(ctx);
    }
  }

  private get skipsTranscriptSummary(): boolean {
    return (
      !!this.params.newAgentSession &&
      "triggerRunId" in this.params.newAgentSession
    );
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

  private async prepareReply(
    messages: PlatypusUIMessage[],
  ): Promise<ReplyToSave | undefined> {
    const last = messages.at(-1);
    if (last?.role !== "assistant") return undefined;
    // why: an automatic reply with only its delivered result and no model output is not saved
    if (last.metadata?.automatic === true && hasOnlyDeliveredParts(last)) {
      return undefined;
    }
    const reply = await this.storeFiles(last);
    return { id: reply.id, write: (tx) => this.writeReply(tx, reply) };
  }

  private async writeReply(tx: Tx, reply: PlatypusUIMessage): Promise<void> {
    const parts = await deliverEntriesInReply(
      tx,
      this.runId,
      reply.parts,
      this.claimToken,
    );
    const content = storable({ parts, metadata: reply.metadata ?? null });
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
  }
}
