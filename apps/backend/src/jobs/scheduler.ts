import {
  and,
  asc,
  count,
  eq,
  isNotNull,
  lte,
  not,
  inArray,
  sql,
} from "drizzle-orm";
import type { CronTriggerConfig } from "@platypus/schemas";
import { nanoid } from "nanoid";
import { db } from "../index.ts";
import {
  a2aTask as a2aTaskTable,
  agentSession as agentSessionTable,
  agentSessionMessage as agentSessionMessageTable,
  trigger as triggerTable,
  triggerRun as triggerRunTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import { fireTrigger } from "../services/trigger-firing.ts";
import {
  deleteTriggerRunFiles,
  type TriggerRunScope,
} from "../services/trigger-run-files.ts";
import { delegatedAgentSessionIds } from "../services/delegated-agent-sessions.ts";
import {
  failAbandonedTriggerRuns,
  liveTriggerRun,
  openPendingTriggerRun,
} from "../services/trigger-run-lifecycle.ts";
import { sendInboundTokenReminders } from "../services/inbound-trigger.ts";
import { sendA2aTokenReminders } from "../services/a2a-token.ts";
import { DAY_MS } from "../services/bearer-token.ts";
import {
  FIRED_ONE_OFF_TTL_DAYS,
  narrowTriggerConfig,
  nextCronRunAt,
  type TriggerRow,
} from "../services/trigger.ts";
import { logger } from "../logger.ts";
import { ADVISORY_LOCK_IDS, withAdvisoryLock } from "../db/advisory-lock.ts";
import {
  agentSessionRunStale,
  runHeartbeatCutoff,
} from "../runs/agent-session-run-heartbeat.ts";
import { triggerPerRunTimeoutMs } from "../runs/trigger-timeouts.ts";
import { sweepMissedEnds, turnEnded } from "../services/a2a-task-lifecycle.ts";
import { sweepOutbox } from "../services/outbox.ts";
import { turnIdForLeaf } from "../services/a2a-task-state.ts";
import { env } from "../env.ts";
import { errorMessage } from "../utils/error-message.ts";
import { oneRow } from "../db/one-row.ts";
import { startWaitingInboxTurns } from "../services/agent-session-inbox.ts";
import {
  insertTaskResultInboxEntry,
  loadTaskResultAgentNames,
  taskResultForSessionEnd,
} from "../services/task-result.ts";
import type { Tx } from "../index.ts";
import type { PlatypusUIMessage } from "../types.ts";

export function scheduleAligned(
  name: string,
  intervalMs: number,
  fn: () => Promise<void>,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  function scheduleNext() {
    const now = Date.now();
    const nextTick = (Math.floor(now / intervalMs) + 1) * intervalMs;
    const delay = nextTick - now;

    timer = setTimeout(() => {
      timer = undefined;
      void (async () => {
        if (stopped) return;
        try {
          await fn();
        } catch (error) {
          logger.error({ error, job: name }, "Scheduled job failed");
        }
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- set by the returned stop callback during the await, which TS narrowing does not track
        if (!stopped) scheduleNext();
      })();
    }, delay);
  }

  scheduleNext();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = undefined;
  };
}

const hasRunningRun = sql`exists (select 1 from ${triggerRunTable} where ${triggerRunTable.triggerId} = ${triggerTable.id} and ${triggerRunTable.status} = 'running')`;

const cronConfigOrNull = (job: TriggerRow): CronTriggerConfig | null => {
  try {
    const typed = narrowTriggerConfig(job);
    if (typed.type === "cron") return typed.config;
  } catch (error) {
    logger.error(
      { triggerId: job.id, error },
      "Skipped a malformed cron trigger",
    );
  }
  return null;
};

export async function processDueTriggers(): Promise<void> {
  const now = new Date();

  const { running } = oneRow(
    await db
      .select({ running: count() })
      .from(triggerRunTable)
      .innerJoin(triggerTable, eq(triggerTable.id, triggerRunTable.triggerId))
      .where(
        and(
          eq(triggerRunTable.status, "running"),
          eq(triggerTable.type, "cron"),
        ),
      ),
  );
  let slots = env().SCHEDULE_MAX_CONCURRENT - running;

  const isDue = and(
    eq(triggerTable.type, "cron"),
    eq(triggerTable.enabled, true),
    lte(triggerTable.nextRunAt, now),
  );
  const due = await db
    .select()
    .from(triggerTable)
    .where(isDue)
    .orderBy(asc(triggerTable.nextRunAt));

  for (const job of due) {
    const config = cronConfigOrNull(job);
    if (!config) continue;
    const nextRunAt = nextCronRunAt(config);
    if (!nextRunAt && !config.isOneOff) {
      logger.error(
        { triggerId: job.id, cronExpression: config.cronExpression },
        "Failed to compute next run for cron trigger; left unclaimed",
      );
      continue;
    }

    if (slots > 0) {
      if (config.isOneOff) {
        // why: commit the fired marker and a pending run row together; an interrupted firing still leaves a record recovery can fail
        const runId = nanoid();
        const claimed = await db.transaction(async (tx) => {
          const [row] = await tx
            .update(triggerTable)
            .set({
              enabled: false,
              nextRunAt: null,
              firedAt: now,
              updatedAt: now,
            })
            .where(and(eq(triggerTable.id, job.id), isDue, not(hasRunningRun)))
            .returning();
          if (!row) return undefined;
          await openPendingTriggerRun(tx, { runId, triggerId: job.id });
          return row;
        });
        if (claimed) {
          slots--;
          void processSingleTrigger(claimed, runId);
          continue;
        }
      } else {
        const [claimed] = await db
          .update(triggerTable)
          .set({ nextRunAt, updatedAt: now })
          .where(and(eq(triggerTable.id, job.id), isDue, not(hasRunningRun)))
          .returning();
        if (claimed) {
          slots--;
          void processSingleTrigger(claimed);
          continue;
        }
      }
    }

    if (!nextRunAt) continue;
    const skipped = await db
      .update(triggerTable)
      .set({ nextRunAt, updatedAt: now })
      .where(and(eq(triggerTable.id, job.id), isDue, hasRunningRun))
      .returning({ id: triggerTable.id });
    if (skipped.length > 0) {
      logger.info(
        { triggerId: job.id, nextRunAt: nextRunAt.toISOString() },
        "Skipped a cron firing: its previous run is still going",
      );
    }
  }
}

async function processSingleTrigger(
  job: TriggerRow,
  runId?: string,
): Promise<void> {
  logger.info(
    { triggerId: job.id, name: job.name, agentId: job.agentId },
    "Processing cron trigger",
  );
  const outcome = await fireTrigger(
    job,
    runId ? { kind: "cron", runId } : { kind: "cron" },
  );
  logger.info(
    { triggerId: job.id, name: job.name, outcome },
    "Cron trigger processed",
  );
}

const RECOVERY_STALE_BUFFER_MS = 5 * 60 * 1000;

function staleCutoff(perRunTimeoutMs: number): Date {
  return new Date(Date.now() - (perRunTimeoutMs + RECOVERY_STALE_BUFFER_MS));
}

export function stuckTriggerCutoff(): Date {
  return staleCutoff(triggerPerRunTimeoutMs());
}

export function stuckPendingTriggerCutoff(): Date {
  return staleCutoff(0);
}

export async function recoverStuckTriggers(): Promise<void> {
  await failAbandonedTriggerRuns({
    runningCutoff: stuckTriggerCutoff(),
    pendingCutoff: stuckPendingTriggerCutoff(),
    agentSessionStaleCutoff: runHeartbeatCutoff(),
  });
}

export async function reapFiredOneOffTriggers(): Promise<void> {
  const cutoff = new Date(Date.now() - FIRED_ONE_OFF_TTL_DAYS * DAY_MS);
  const expired = and(
    isNotNull(triggerTable.firedAt),
    sql`not exists (select 1 from ${triggerRunTable} where ${triggerRunTable.triggerId} = ${triggerTable.id} and ${liveTriggerRun()})`,
    sql`coalesce((select max(${triggerRunTable.completedAt}) from ${triggerRunTable} where ${triggerRunTable.triggerId} = ${triggerTable.id}), ${triggerTable.firedAt}) < ${cutoff}`,
  );

  const reaped = await db.transaction(async (tx) => {
    const expiring = await tx
      .select({
        triggerId: triggerTable.id,
        runId: triggerRunTable.id,
        orgId: workspaceTable.organizationId,
        workspaceId: triggerTable.workspaceId,
      })
      .from(triggerTable)
      // why: the workspace is NOT NULL, so this narrows nothing; it sources the orgId the run-file scope needs
      .innerJoin(
        workspaceTable,
        eq(workspaceTable.id, triggerTable.workspaceId),
      )
      .leftJoin(triggerRunTable, eq(triggerRunTable.triggerId, triggerTable.id))
      .where(expired);
    if (expiring.length === 0) return [];

    const records = new Map<
      string,
      {
        triggerId: string;
        orgId: string;
        workspaceId: string;
        runIds: string[];
        delegatedIds: string[];
      }
    >();
    for (const { triggerId, runId, orgId, workspaceId } of expiring) {
      const record = records.get(triggerId) ?? {
        triggerId,
        orgId,
        workspaceId,
        runIds: [],
        delegatedIds: [],
      };
      if (runId) record.runIds.push(runId);
      records.set(triggerId, record);
    }
    for (const record of records.values()) {
      record.delegatedIds = await delegatedAgentSessionIds(tx, record.runIds);
    }

    const deleted = await tx
      .delete(triggerTable)
      .where(and(expired, inArray(triggerTable.id, [...records.keys()])))
      .returning({ id: triggerTable.id });
    const deletedIds = new Set(deleted.map(({ id }) => id));
    return [...records.values()].filter(({ triggerId }) =>
      deletedIds.has(triggerId),
    );
  });

  if (reaped.length === 0) return;

  const sessionsByScope = new Map<
    string,
    { scope: TriggerRunScope; sessionIds: string[] }
  >();
  for (const { orgId, workspaceId, runIds, delegatedIds } of reaped) {
    const key = `${orgId}/${workspaceId}`;
    const group = sessionsByScope.get(key) ?? {
      scope: { orgId, workspaceId },
      sessionIds: [],
    };
    group.sessionIds.push(...runIds, ...delegatedIds);
    sessionsByScope.set(key, group);
  }
  await Promise.all(
    [...sessionsByScope.values()].map(({ scope, sessionIds }) =>
      deleteTriggerRunFiles(scope, sessionIds),
    ),
  );

  logger.info({ count: reaped.length }, "Reaped expired One-off Triggers");
}

type StuckSessionCandidate = {
  id: string;
  workspaceId: string;
  activeLeafId: string | null;
  parentAgentSessionId: string | null;
};

type RecoveredTask = {
  id: string;
  activeLeafId: string | null;
  parentAgentSessionId: string;
};

const loadRecoveredTaskReply = async (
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

const writeRecoveredTaskResults = async (
  tx: Tx,
  workspaceId: string,
  rows: readonly RecoveredTask[],
): Promise<void> => {
  const names = await loadTaskResultAgentNames(
    tx,
    rows.map(({ id }) => id),
  );
  for (const row of rows) {
    const reply = await loadRecoveredTaskReply(tx, row.id, row.activeLeafId);
    const result = taskResultForSessionEnd({
      status: "failed",
      reply,
      agentName: names.get(row.id) ?? "the delegated Agent",
      restarted: true,
    });
    await insertTaskResultInboxEntry(tx, {
      parentAgentSessionId: row.parentAgentSessionId,
      workspaceId,
      taskAgentSessionId: row.id,
      outcome: result.outcome,
      text: result.text,
    });
  }
};

const recoverWorkspaceStuckSessions = async (
  workspaceId: string,
  candidates: readonly StuckSessionCandidate[],
  cutoff: Date,
): Promise<{ id: string; activeLeafId: string | null }[]> =>
  db.transaction(async (tx) => {
    // why: a delete or transfer takes the Workspace first, so recovery and delete cannot cross
    const [workspace] = await tx
      .select({ id: workspaceTable.id })
      .from(workspaceTable)
      .where(eq(workspaceTable.id, workspaceId))
      .for("share")
      .limit(1);
    if (!workspace) return [];

    const updated: {
      id: string;
      activeLeafId: string | null;
      parentAgentSessionId: string | null;
    }[] = [];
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
          parentAgentSessionId: agentSessionTable.parentAgentSessionId,
        });
      if (row) updated.push(row);
    }

    const tasks: RecoveredTask[] = [];
    for (const row of updated) {
      if (row.parentAgentSessionId) {
        tasks.push({
          id: row.id,
          activeLeafId: row.activeLeafId,
          parentAgentSessionId: row.parentAgentSessionId,
        });
      }
    }
    if (tasks.length > 0) {
      await writeRecoveredTaskResults(tx, workspaceId, tasks);
    }
    return updated.map(({ id, activeLeafId }) => ({ id, activeLeafId }));
  });

export async function recoverStuckAgentSessions(): Promise<void> {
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
    orphaned.push(
      ...(await recoverWorkspaceStuckSessions(workspaceId, group, cutoff)),
    );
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
}

const TOKEN_REMINDER_INTERVAL_MS = 60 * 60 * 1000;

export function startScheduler(): () => void {
  const intervalMs = env().SCHEDULE_SCHEDULER_INTERVAL_MS;
  let lastTokenReminderSweepAt: number | null = null;
  let outboxSweepRunning = false;
  const kickOutboxSweep = (): void => {
    if (outboxSweepRunning) return;
    outboxSweepRunning = true;
    void sweepOutbox().finally(() => {
      outboxSweepRunning = false;
    });
  };

  async function sweepTokenRemindersIfDue(): Promise<void> {
    const now = Date.now();
    if (
      lastTokenReminderSweepAt !== null &&
      now - lastTokenReminderSweepAt < TOKEN_REMINDER_INTERVAL_MS
    ) {
      return;
    }
    await sendInboundTokenReminders(new Date(now));
    await sendA2aTokenReminders(new Date(now));
    lastTokenReminderSweepAt = now;
  }

  logger.info(
    `Starting scheduler (interval: ${intervalMs}ms, wall-clock aligned)`,
  );

  return scheduleAligned("trigger-scheduler", intervalMs, async () => {
    await withAdvisoryLock(
      db.$client,
      ADVISORY_LOCK_IDS.scheduler,
      async () => {
        try {
          await recoverStuckTriggers();
        } catch (error) {
          logger.error({ error }, "Trigger recovery sweep failed");
        }
        try {
          await reapFiredOneOffTriggers();
        } catch (error) {
          logger.error({ error }, "One-off Trigger reap failed");
        }
        try {
          await recoverStuckAgentSessions();
        } catch (error) {
          logger.error({ error }, "Session recovery sweep failed");
        }
        // why: a restart loses in-process run-end kicks, so waiting Inbox entries are found here
        void startWaitingInboxTurns().catch((error: unknown) => {
          logger.error({ error }, "Starting waiting Inbox Turns failed");
        });
        // why: due Triggers fire before any delivery sweep, and the sweep runs in the background so it never holds the lock
        try {
          await processDueTriggers();
        } catch (error) {
          logger.error({ error }, "Processing due Triggers failed");
        }
        await sweepMissedEnds({ sweepOutbox: false });
        kickOutboxSweep();
        try {
          await sweepTokenRemindersIfDue();
        } catch (error) {
          logger.error({ error }, "Token expiry reminders failed");
        }
      },
      { wait: false },
    );
  });
}
