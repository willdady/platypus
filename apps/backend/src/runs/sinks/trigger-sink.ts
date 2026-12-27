import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, type Executor } from "../../index.ts";
import {
  triggerRun as triggerRunTable,
  triggerRunEvent as triggerRunEventTable,
  workspace as workspaceTable,
} from "../../db/schema.ts";
import type {
  EventTriggerEvent,
  EventTriggerEventPayload,
} from "@platypus/schemas";
import { logger } from "../../logger.ts";
import { FlushScheduler } from "../flush-scheduler.ts";
import { runRegistry } from "../run-registry.ts";
import {
  adoptPendingTriggerRun,
  endTriggerRun,
  openTriggerRun,
  triggerRunStats,
} from "../../services/trigger-run-lifecycle.ts";
import { eventStatusForRun, type RunEventRecorder } from "../run-events.ts";
import type {
  ResolvedRunPlan,
  RunId,
  RunSink,
  RunStats,
  RunStatus,
} from "../types.ts";
import type { PlatypusUIMessage } from "../../types.ts";
import type { Tx } from "../../index.ts";

export type TriggerSinkParams = {
  triggerId: string;
  workspaceId: string;
  ownerId: string;
  entityId?: string;
  eventType?: EventTriggerEvent;
  eventData?: EventTriggerEventPayload["data"];
  adoptPendingRow?: boolean;
  flushIntervalMs?: number;
  onRunRecorded?: (tx: Tx) => Promise<void>;
  onRunCommitted?: () => void;
};

// why: the run row's claim no longer matches; the recovered run owns the row now
class TriggerClaimLostError extends Error {}

export class TriggerSink implements RunSink {
  private latestStats: RunStats = {};
  private flusher?: FlushScheduler;
  private events?: RunEventRecorder;
  private runId = "";
  // why: the worker's ownership token, stamped when the row is opened or adopted and checked on every write
  private readonly claimToken = randomUUID();
  private lost = false;
  private readonly params: TriggerSinkParams;

  constructor(params: TriggerSinkParams) {
    this.params = params;
  }

  async onStart(ctx: {
    runId: RunId;
    messages: PlatypusUIMessage[];
    events?: RunEventRecorder;
  }): Promise<void> {
    this.runId = ctx.runId;
    this.events = ctx.events;
    await db.transaction(async (tx) => {
      const [owned] = await tx
        .select({ id: workspaceTable.id })
        .from(workspaceTable)
        .where(
          and(
            eq(workspaceTable.id, this.params.workspaceId),
            eq(workspaceTable.ownerId, this.params.ownerId),
          ),
        )
        .for("share");
      if (!owned) {
        throw new Error(
          `Workspace '${this.params.workspaceId}' no longer has the Owner this run acts as; trigger run '${ctx.runId}' not started`,
        );
      }
      if (this.params.adoptPendingRow) {
        await adoptPendingTriggerRun(tx, ctx.runId, this.claimToken);
      } else {
        await openTriggerRun(tx, {
          runId: ctx.runId,
          triggerId: this.params.triggerId,
          claimToken: this.claimToken,
          entityId: this.params.entityId,
          eventType: this.params.eventType,
          eventData: this.params.eventData,
        });
      }
      await this.params.onRunRecorded?.(tx);
    });
    this.params.onRunCommitted?.();

    this.flusher = new FlushScheduler(
      () => this.flush(),
      this.params.flushIntervalMs,
    );
    this.events?.subscribe(() => this.flusher?.bump());
  }

  async onResolved(ctx: {
    runId: RunId;
    plan: ResolvedRunPlan;
  }): Promise<void> {
    const unloaded = ctx.plan.unloadedToolSets ?? [];
    if (unloaded.length === 0) return;
    await db
      .update(triggerRunTable)
      .set({ unloadedToolSets: [...unloaded] })
      .where(
        and(
          eq(triggerRunTable.id, ctx.runId),
          eq(triggerRunTable.runClaim, this.claimToken),
        ),
      );
  }

  onProgress(ctx: {
    runId: RunId;
    messages: PlatypusUIMessage[];
    stats: RunStats;
  }): Promise<void> {
    this.latestStats = ctx.stats;
    this.flusher?.bump();
    return Promise.resolve();
  }

  async onFinish(ctx: {
    runId: RunId;
    status: RunStatus;
    messages: PlatypusUIMessage[];
    stats: RunStats;
    error?: Error;
    finalText?: string;
  }): Promise<void> {
    await this.flusher?.dispose();
    this.flusher = undefined;

    this.events?.closeOpen(eventStatusForRun(ctx.status));
    let flushFailed = false;
    if (!this.lost) {
      // why: drain before the transaction so a commit-phase failure can restore the batch too
      const batch = this.events?.drain();
      try {
        await db.transaction(async (tx) => {
          await this.assertHeld(tx);
          if (batch) await this.writeEventBatch(tx, batch);
        });
      } catch (error) {
        if (batch) this.events?.requeue(batch);
        if (error instanceof TriggerClaimLostError) {
          this.loseClaim();
        } else {
          // why: the run row must still reach its terminal status; the lost events are marked truncated
          flushFailed = true;
          logger.error(
            { error, runId: ctx.runId },
            "Error writing a trigger run's final events",
          );
        }
      }
    }

    await endTriggerRun({
      runId: ctx.runId,
      status: ctx.status,
      stats: ctx.stats,
      error: ctx.error,
      finalText: ctx.finalText,
      eventsTruncated: flushFailed || (this.events?.eventsTruncated ?? false),
      failedToolCalls: this.events?.failedToolCalls ?? 0,
      claimToken: this.claimToken,
    });
  }

  private holdsClaim() {
    return and(
      eq(triggerRunTable.id, this.runId),
      eq(triggerRunTable.runClaim, this.claimToken),
    );
  }

  // why: lock the run row and prove it still carries this worker's claim before any stats/event write
  private async assertHeld(tx: Executor): Promise<void> {
    const [held] = await tx
      .select({ id: triggerRunTable.id })
      .from(triggerRunTable)
      .where(this.holdsClaim())
      .for("update");
    if (!held) throw new TriggerClaimLostError();
  }

  // why: recovery nulls the claim and fails the row; a stale worker stops writing and cancels its run
  private loseClaim(): void {
    if (this.lost) return;
    this.lost = true;
    logger.warn(
      { runId: this.runId },
      "Trigger run lost its claim; stopping its writes",
    );
    runRegistry.cancel(this.runId);
  }

  private async flush(): Promise<void> {
    if (this.lost) return;
    const triggerStats = triggerRunStats(this.latestStats);
    const truncated = this.events?.eventsTruncated ?? false;
    const failedToolCalls = this.events?.failedToolCalls ?? 0;
    const values: Partial<typeof triggerRunTable.$inferInsert> = {
      ...(triggerStats != null ? { stats: triggerStats } : {}),
      ...(truncated ? { eventsTruncated: true } : {}),
      ...(failedToolCalls > 0 ? { failedToolCalls } : {}),
    };
    // why: drain before the transaction so a rollback or an unknown commit restores the whole batch
    const batch = this.events?.drain();
    const hasBatch =
      !!batch && (batch.inserts.length > 0 || batch.updates.length > 0);
    // why: a stats-less, event-less flush has nothing to own; the event recorder alone still needs its claim guard
    if (Object.keys(values).length === 0 && !hasBatch) return;
    try {
      await db.transaction(async (tx) => {
        await this.assertHeld(tx);
        if (Object.keys(values).length > 0) {
          await tx.update(triggerRunTable).set(values).where(this.holdsClaim());
        }
        if (batch) await this.writeEventBatch(tx, batch);
      });
    } catch (error) {
      if (batch) this.events?.requeue(batch);
      if (error instanceof TriggerClaimLostError) {
        this.loseClaim();
        return;
      }
      throw error;
    }
  }

  private async writeEventBatch(
    executor: Executor,
    batch: ReturnType<RunEventRecorder["drain"]>,
  ): Promise<void> {
    if (batch.inserts.length > 0) {
      await executor
        .insert(triggerRunEventTable)
        .values(
          batch.inserts.map((event) => ({
            id: event.id,
            runId: event.runId,
            parentEventId: event.parentEventId,
            seq: event.seq,
            type: event.type,
            toolName: event.toolName,
            startedAt: event.startedAt,
            durationMs: event.durationMs,
            status: event.status,
            error: event.error,
            modelSwitch: event.modelSwitch,
            childrenTruncated: event.childrenTruncated,
          })),
        )
        // why: a retried batch may have committed already; upsert, or its events duplicate or go stale
        .onConflictDoUpdate({
          target: triggerRunEventTable.id,
          set: {
            status: sql`excluded.status`,
            durationMs: sql`excluded.duration_ms`,
            error: sql`excluded.error`,
            childrenTruncated: sql`excluded.children_truncated`,
          },
        });
    }
    if (batch.updates.length > 0) {
      const rows = batch.updates.map(
        (patch) => sql`(
          ${patch.id}::text,
          ${patch.status}::text,
          ${patch.durationMs}::integer,
          ${patch.error === null ? null : JSON.stringify(patch.error)}::jsonb,
          ${patch.childrenTruncated}::boolean
        )`,
      );
      await executor.execute(sql`
        update ${triggerRunEventTable}
        set
          "status" = v."status",
          "duration_ms" = v."duration_ms",
          "error" = v."error",
          "children_truncated" = v."children_truncated"
        from (values ${sql.join(rows, sql`, `)})
          as v("id", "status", "duration_ms", "error", "children_truncated")
        where ${triggerRunEventTable}."id" = v."id"
      `);
    }
  }
}
