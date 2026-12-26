import {
  and,
  desc,
  eq,
  exists,
  inArray,
  lt,
  lte,
  ne,
  notInArray,
  or,
  type SQLWrapper,
} from "drizzle-orm";
import { nanoid } from "nanoid";
import { db, type Executor, type Tx } from "../index.ts";
import { oneRow } from "../db/one-row.ts";
import {
  agentSession as agentSessionTable,
  trigger as triggerTable,
  triggerRun as triggerRunTable,
  triggerRunEvent as triggerRunEventTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import { logger } from "../logger.ts";
import { errorMessage } from "../utils/error-message.ts";
import {
  afterCommit,
  transactionWithFollowUp,
  type FollowUpTx,
} from "../db/transaction.ts";
import { agentSessionRunStale } from "../runs/agent-session-run-heartbeat.ts";
import {
  deleteTriggerRunFiles,
  deleteTriggerRunFilesForTrigger,
  type TriggerRunScope,
} from "./trigger-run-files.ts";
import { triggerBreakerConfig } from "./trigger-breaker.ts";
import { delegatedAgentSessionIds } from "./delegated-agent-sessions.ts";
import {
  announceTriggerRunsEnded,
  endedTriggerRunColumns,
  type EndedTriggerRun,
} from "./trigger-run-announce.ts";
import type { RunStats, RunStatus } from "../runs/types.ts";
import type {
  EventTriggerEvent,
  EventTriggerEventPayload,
  TriggerRunStats,
  TriggerRunStatus,
} from "@platypus/schemas";
import type { EventRunHooks } from "./event-run-hooks.ts";

export type { EndedTriggerRun } from "./trigger-run-announce.ts";

export const LIVE_TRIGGER_RUN_STATUSES: TriggerRunStatus[] = [
  "pending",
  "running",
];

export const liveTriggerRun = () =>
  inArray(triggerRunTable.status, LIVE_TRIGGER_RUN_STATUSES);

export const notLiveTriggerRun = () =>
  notInArray(triggerRunTable.status, LIVE_TRIGGER_RUN_STATUSES);

const runRowValues = (input: {
  runId: string;
  triggerId: string;
  status: TriggerRunStatus;
  entityId: string | null;
  eventType: EventTriggerEvent | null;
  eventData:
    | EventTriggerEventPayload["data"]
    | { inputs: Record<string, string> }
    | null;
  claimToken?: string | null;
}) => {
  const now = new Date();
  return {
    id: input.runId,
    triggerId: input.triggerId,
    status: input.status,
    runClaim: input.claimToken ?? null,
    entityId: input.entityId,
    eventType: input.eventType,
    eventData: input.eventData,
    startedAt: now,
    createdAt: now,
  };
};

export type OpenTriggerRunInput = {
  runId: string;
  triggerId: string;
  entityId?: string;
  eventType?: EventTriggerEvent;
  eventData?: EventTriggerEventPayload["data"];
  claimToken: string;
};

export const openTriggerRun = async (
  tx: Tx,
  input: OpenTriggerRunInput,
): Promise<void> => {
  await tx.insert(triggerRunTable).values(
    runRowValues({
      runId: input.runId,
      triggerId: input.triggerId,
      status: "running",
      claimToken: input.claimToken,
      entityId: input.entityId ?? null,
      eventType: input.eventType ?? null,
      eventData: input.eventData ?? null,
    }),
  );
};

export const openPendingTriggerRun = async (
  tx: Tx,
  input: { runId: string; triggerId: string },
): Promise<void> => {
  // why: a one-off claim and its run row commit together, so a crash never leaves a spent Trigger with no record
  await tx.insert(triggerRunTable).values(
    runRowValues({
      runId: input.runId,
      triggerId: input.triggerId,
      status: "pending",
      entityId: null,
      eventType: null,
      eventData: null,
    }),
  );
};

export const adoptPendingTriggerRun = async (
  tx: Tx,
  runId: string,
  claimToken: string,
): Promise<void> => {
  const adopted = await tx
    .update(triggerRunTable)
    .set({ status: "running", startedAt: new Date(), runClaim: claimToken })
    .where(
      and(eq(triggerRunTable.id, runId), eq(triggerRunTable.status, "pending")),
    )
    .returning({ id: triggerRunTable.id });
  if (adopted.length === 0) {
    throw new Error(`Trigger run '${runId}' is no longer pending; not started`);
  }
};

export type AcceptInboundTriggerRunInput = {
  runId: string;
  triggerId: string;
  entityId: string;
  inputs: Record<string, string>;
};

export const acceptInboundTriggerRun = async (
  tx: Tx,
  input: AcceptInboundTriggerRunInput,
): Promise<void> => {
  await tx.insert(triggerRunTable).values(
    runRowValues({
      runId: input.runId,
      triggerId: input.triggerId,
      status: "pending",
      entityId: input.entityId,
      eventType: null,
      eventData: { inputs: input.inputs },
    }),
  );
};

export type SuppressedTriggerRunInput = {
  triggerId: string;
  entityId: string;
  eventType?: EventTriggerEvent | null;
  eventData?:
    | EventTriggerEventPayload["data"]
    | { inputs: Record<string, string> }
    | null;
};

export const recordSuppressedTriggerRun = async (
  database: Executor,
  input: SuppressedTriggerRunInput & { runId: string },
): Promise<EndedTriggerRun> => {
  const suppressed = await database
    .insert(triggerRunTable)
    .values(
      runRowValues({
        runId: input.runId,
        triggerId: input.triggerId,
        status: "suppressed",
        entityId: input.entityId,
        eventType: input.eventType ?? null,
        eventData: input.eventData ?? null,
      }),
    )
    .returning(endedTriggerRunColumns);
  return oneRow(suppressed);
};

export const suppressTriggerRun = async (
  input: SuppressedTriggerRunInput,
  hooks?: EventRunHooks,
): Promise<void> => {
  await transactionWithFollowUp(db, async (tx) => {
    const recorded = await recordSuppressedTriggerRun(tx, {
      ...input,
      runId: nanoid(),
    });
    await triggerRunsEnded(tx, [recorded]);
    await hooks?.onRunRecorded?.(tx);
  });
  hooks?.onRunCommitted?.();
};

const toTriggerRunStatus = (status: RunStatus): TriggerRunStatus => {
  switch (status) {
    case "succeeded":
      return "success";
    case "cancelled":
      return "cancelled";
    default:
      return "failed";
  }
};

export const triggerRunStats = (stats: RunStats): TriggerRunStats | null => {
  if (stats.steps == null) return null;
  return {
    steps: stats.steps ?? 0,
    toolCalls: stats.toolCalls ?? [],
    inputTokens: stats.inputTokens ?? 0,
    outputTokens: stats.outputTokens ?? 0,
    ...(stats.contextOccupancy === undefined
      ? {}
      : { contextOccupancy: stats.contextOccupancy }),
    ...(stats.cacheReadTokens === undefined
      ? {}
      : { cacheReadTokens: stats.cacheReadTokens }),
    ...(stats.cacheWriteTokens === undefined
      ? {}
      : { cacheWriteTokens: stats.cacheWriteTokens }),
    ...(stats.truncatedByTokenLimit
      ? { truncatedByTokenLimit: true as const }
      : {}),
    ...(stats.stoppedAtStepLimit ? { stoppedAtStepLimit: true as const } : {}),
    ...(stats.usageByModel ? { usageByModel: stats.usageByModel } : {}),
    ...(stats.fallback ? { fallback: stats.fallback } : {}),
  };
};

export type EndTriggerRunInput = {
  runId: string;
  status: RunStatus;
  stats: RunStats;
  error?: Error;
  finalText?: string;
  eventsTruncated: boolean;
  failedToolCalls: number;
  claimToken: string;
};

export const endTriggerRun = async (
  input: EndTriggerRunInput,
): Promise<void> => {
  await transactionWithFollowUp(db, async (tx) => {
    const rows = await tx
      .update(triggerRunTable)
      .set({
        status: toTriggerRunStatus(input.status),
        errorMessage: input.error?.message ?? null,
        stats: triggerRunStats(input.stats),
        completedAt: new Date(),
        finalText: input.finalText ?? null,
        eventsTruncated: input.eventsTruncated,
        failedToolCalls: input.failedToolCalls,
      })
      .where(
        and(
          eq(triggerRunTable.id, input.runId),
          liveTriggerRun(),
          eq(triggerRunTable.runClaim, input.claimToken),
        ),
      )
      .returning(endedTriggerRunColumns);
    if (rows.length > 0) await triggerRunsEnded(tx, rows);
  });
};

export const failUnstartedTriggerRun = async (
  runId: string,
  error: unknown,
): Promise<void> => {
  try {
    await transactionWithFollowUp(db, async (tx) => {
      const rows = await tx
        .update(triggerRunTable)
        .set({
          status: "failed",
          errorMessage: errorMessage(error),
          completedAt: new Date(),
        })
        .where(
          and(
            eq(triggerRunTable.id, runId),
            eq(triggerRunTable.status, "pending"),
          ),
        )
        .returning(endedTriggerRunColumns);
      if (rows.length > 0) await triggerRunsEnded(tx, rows);
    });
  } catch (updateError) {
    logger.error(
      { runId, error: errorMessage(updateError) },
      "Failed to mark a pending trigger run as failed",
    );
  }
};

const ABANDONED_RUN_MESSAGE = "Server restarted during execution";

export const failAbandonedTriggerRuns = async ({
  runningCutoff,
  pendingCutoff,
  agentSessionStaleCutoff,
}: {
  runningCutoff: Date;
  pendingCutoff: Date;
  agentSessionStaleCutoff: Date;
}): Promise<void> => {
  // why: a Session in any state is dead only once its heartbeat is stale, protecting the fresh sink finish window and covering the Session/run write crash gap once stale.
  const deadAgentSession = db
    .select({ id: agentSessionTable.triggerRunId })
    .from(agentSessionTable)
    .where(
      and(
        eq(agentSessionTable.triggerRunId, triggerRunTable.id),
        agentSessionRunStale(agentSessionStaleCutoff),
      ),
    );

  const abandoned = await transactionWithFollowUp(db, async (tx) => {
    const rows = await tx
      .update(triggerRunTable)
      .set({
        status: "failed",
        errorMessage: ABANDONED_RUN_MESSAGE,
        completedAt: new Date(),
        // why: invalidate the worker's claim so its fenced stats/event writes match zero rows
        runClaim: null,
      })
      .where(
        or(
          and(
            eq(triggerRunTable.status, "running"),
            lt(triggerRunTable.startedAt, runningCutoff),
          ),
          and(
            eq(triggerRunTable.status, "pending"),
            lt(triggerRunTable.startedAt, pendingCutoff),
          ),
          and(eq(triggerRunTable.status, "running"), exists(deadAgentSession)),
        ),
      )
      .returning(endedTriggerRunColumns);

    if (rows.length === 0) return rows;

    await tx
      .update(triggerRunEventTable)
      .set({ status: "error" })
      .where(
        and(
          inArray(
            triggerRunEventTable.runId,
            rows.map((run) => run.runId),
          ),
          eq(triggerRunEventTable.status, "running"),
        ),
      );

    await triggerRunsEnded(tx, rows);
    return rows;
  });

  if (abandoned.length === 0) return;

  logger.warn(
    {
      count: abandoned.length,
      runningCutoff: runningCutoff.toISOString(),
      pendingCutoff: pendingCutoff.toISOString(),
      agentSessionStaleCutoff: agentSessionStaleCutoff.toISOString(),
    },
    "Marked orphaned trigger runs as failed (age cutoff or stale Session heartbeat)",
  );
};

export const cancelPendingTriggerRuns = async (
  tx: Tx,
  triggerIds: SQLWrapper | readonly string[],
): Promise<EndedTriggerRun[]> => {
  return tx
    .update(triggerRunTable)
    .set({ status: "cancelled", completedAt: new Date() })
    .where(
      and(
        inArray(triggerRunTable.triggerId, triggerIds),
        eq(triggerRunTable.status, "pending"),
      ),
    )
    .returning(endedTriggerRunColumns);
};

const pruneEndedTriggerRuns = async (
  ended: readonly EndedTriggerRun[],
): Promise<void> => {
  if (ended.length === 0) return;
  for (const triggerId of new Set(ended.map((run) => run.triggerId))) {
    try {
      await retainTriggerRunsFor(triggerId);
    } catch (error) {
      logger.error(
        { triggerId, error: errorMessage(error) },
        "Failed to retain trigger runs",
      );
    }
  }
};

export const triggerRunsEnded = async (
  transaction: FollowUpTx,
  ended: readonly EndedTriggerRun[],
): Promise<void> => {
  if (ended.length === 0) return;
  await announceTriggerRunsEnded(transaction, [...ended]);
  afterCommit(transaction, () => pruneEndedTriggerRuns(ended));
};

const retainTriggerRunsFor = async (triggerId: string): Promise<void> => {
  const [current] = await db
    .select({
      maxRunsToKeep: triggerTable.maxRunsToKeep,
      workspaceId: triggerTable.workspaceId,
      orgId: workspaceTable.organizationId,
    })
    .from(triggerTable)
    .leftJoin(workspaceTable, eq(workspaceTable.id, triggerTable.workspaceId))
    .where(eq(triggerTable.id, triggerId))
    .limit(1);
  if (!current) return;
  await retainTriggerRuns(
    triggerId,
    current.maxRunsToKeep,
    current.orgId
      ? { orgId: current.orgId, workspaceId: current.workspaceId }
      : undefined,
  );
};

export const retainTriggerRuns = async (
  triggerId: string,
  maxRunsToKeep: number,
  scope?: TriggerRunScope,
): Promise<void> => {
  const { windowSeconds, suppressedRunsToKeep } = triggerBreakerConfig();
  const newest =
    maxRunsToKeep > 0
      ? await db
          .select({ id: triggerRunTable.id })
          .from(triggerRunTable)
          .where(
            and(
              eq(triggerRunTable.triggerId, triggerId),
              ne(triggerRunTable.status, "suppressed"),
            ),
          )
          .orderBy(desc(triggerRunTable.startedAt))
          .limit(maxRunsToKeep)
      : [];
  const suppressed = await db
    .select({ id: triggerRunTable.id })
    .from(triggerRunTable)
    .where(
      and(
        eq(triggerRunTable.triggerId, triggerId),
        eq(triggerRunTable.status, "suppressed"),
      ),
    )
    .orderBy(desc(triggerRunTable.startedAt))
    .limit(suppressedRunsToKeep);

  const needsRunPrune = maxRunsToKeep > 0 && newest.length >= maxRunsToKeep;
  const needsSuppressedPrune = suppressed.length >= suppressedRunsToKeep;
  if (!needsRunPrune && !needsSuppressedPrune) return;

  const { deletedCount, deletedSessionIds } = await db.transaction(
    async (tx) => {
      let count = 0;
      const runIds: string[] = [];
      const delegatedIds: string[] = [];

      if (needsRunPrune) {
        const since = new Date(Date.now() - windowSeconds * 1000);
        const deletable = and(
          eq(triggerRunTable.triggerId, triggerId),
          ne(triggerRunTable.status, "suppressed"),
          notLiveTriggerRun(),
          lte(triggerRunTable.startedAt, since),
          notInArray(
            triggerRunTable.id,
            newest.map((row) => row.id),
          ),
        );
        const doomedRunIds = (
          await tx
            .select({ id: triggerRunTable.id })
            .from(triggerRunTable)
            .where(deletable)
            .for("update")
        ).map(({ id }) => id);
        delegatedIds.push(
          ...(await delegatedAgentSessionIds(tx, doomedRunIds)),
        );
        const removed = await tx
          .delete(triggerRunTable)
          .where(deletable)
          .returning({ id: triggerRunTable.id });
        count += removed.length;
        runIds.push(...removed.map(({ id }) => id));
      }

      if (needsSuppressedPrune) {
        const suppressedDeletable = and(
          eq(triggerRunTable.triggerId, triggerId),
          eq(triggerRunTable.status, "suppressed"),
          notInArray(
            triggerRunTable.id,
            suppressed.map((row) => row.id),
          ),
        );
        const doomedSuppressedIds = (
          await tx
            .select({ id: triggerRunTable.id })
            .from(triggerRunTable)
            .where(suppressedDeletable)
            .for("update")
        ).map(({ id }) => id);
        delegatedIds.push(
          ...(await delegatedAgentSessionIds(tx, doomedSuppressedIds)),
        );
        const removedSuppressed = await tx
          .delete(triggerRunTable)
          .where(suppressedDeletable)
          .returning({ id: triggerRunTable.id });
        count += removedSuppressed.length;
        runIds.push(...removedSuppressed.map(({ id }) => id));
      }

      return {
        deletedCount: count,
        deletedSessionIds: [...runIds, ...delegatedIds],
      };
    },
  );

  if (deletedCount > 0) {
    if (scope) {
      await deleteTriggerRunFiles(scope, deletedSessionIds);
    } else {
      await deleteTriggerRunFilesForTrigger(triggerId, deletedSessionIds);
    }

    logger.info(
      {
        triggerId,
        deletedCount,
        maxRunsToKeep,
        windowSeconds,
        suppressedRunsToKeep,
      },
      "Cleaned up old trigger runs",
    );
  }
};
