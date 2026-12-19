import { createHash } from "node:crypto";
import { nanoid } from "nanoid";
import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type {
  EventTriggerEventPayload,
  WebhookEventPayload,
} from "@platypus/schemas";
import { db, type Executor } from "../index.ts";
import {
  a2aPushConfig as a2aPushConfigTable,
  a2aTask as a2aTaskTable,
  chat as chatTable,
  outbox as outboxTable,
  trigger as triggerTable,
  webhook as webhookTable,
  type A2aPushAuthentication,
} from "../db/schema.ts";
import { logger } from "../logger.ts";
import { errorMessage } from "../utils/error-message.ts";
import { env } from "../env.ts";
import { afterCommit } from "../db/executor-context.ts";
import { A2A_CONTENT_TYPE, StreamResponse } from "@a2a-js/sdk";
import { postWithRetries, deliverWebhook } from "./webhook-delivery.ts";
import { fireTrigger, type EventContext } from "./trigger-firing.ts";
import { readRecordedTask, type TaskRow } from "./a2a-task-state.ts";
import { taskIsLive } from "./a2a-liveness.ts";
import { webhookEventEntity } from "@platypus/schemas";
import { withEventRunHooks } from "./event-run-hooks.ts";

export type OutboxRow = typeof outboxTable.$inferSelect;
export type OutboxInsert = typeof outboxTable.$inferInsert;

export const WEBHOOK_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const EVENT_TRIGGER_DEBOUNCE_MS = 5_000;
export const EVENT_TRIGGER_MAX_AGE_AFTER_WINDOW_MS = 10 * 60 * 1000;
export const A2A_PUSH_MAX_AGE_MS = 10 * 60 * 1000;
export const PUSH_LEASE_MS = 5 * 60 * 1000;
export const MAX_PUSHES_PER_TASK = 5;
export const MAX_CONCURRENT_PUSHES = 8;
export const OUTBOX_LEASE_MS = PUSH_LEASE_MS;
export const OUTBOX_SWEEP_CONCURRENCY = 8;
export const OUTBOX_SWEEP_BUDGET_MS = 15_000;

let pushesInFlight = 0;
const waitingForPushSlot: (() => void)[] = [];

const withPushSlot = async <T>(send: () => Promise<T>): Promise<T> => {
  if (pushesInFlight < MAX_CONCURRENT_PUSHES) pushesInFlight++;
  else await new Promise<void>((resolve) => waitingForPushSlot.push(resolve));
  try {
    return await send();
  } finally {
    const next = waitingForPushSlot.shift();
    if (next) next();
    else pushesInFlight--;
  }
};

type WebhookOutboxPayload = {
  webhookId: string;
  configHash: string;
  body: string;
  timestamp: string;
  event: string;
};

export type EventTriggerOutboxPayload = {
  orgId: string;
  workspaceId: string;
  triggerId: string;
  triggerAgentId: string | null;
  event: string;
  entityId?: string;
  eventContext: EventContext;
  causingAgents: string[];
  originatingTriggerId?: string;
  eventsFolded: number;
};

type A2aPushOutboxPayload = {
  taskId: string;
  configId: string;
  configHash: string;
};

const hashConfig = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

const webhookConfigHash = (webhook: {
  url: string;
  signingSecret: string;
  headers: Record<string, string> | null;
  enabled: boolean;
  events: string[];
}): string =>
  hashConfig([
    webhook.url,
    webhook.signingSecret,
    webhook.headers
      ? Object.entries(webhook.headers).sort(([a], [b]) => a.localeCompare(b))
      : null,
    webhook.enabled,
    [...webhook.events].sort(),
  ]);

export const a2aPushConfigHash = (config: {
  url: string;
  token: string | null;
  authentication: A2aPushAuthentication | null;
}): string =>
  hashConfig([
    config.url,
    config.token ?? null,
    config.authentication?.scheme ?? null,
    config.authentication?.credentials ?? null,
  ]);

export const a2aPushOutboxKey = (taskId: string, configId: string): string =>
  `a2a_push:${taskId}:${configId}`;

export const discardA2aPushOutboxRows = async (
  database: Executor,
  taskId: string,
  configId: string,
): Promise<void> => {
  await database
    .delete(outboxTable)
    .where(
      and(
        eq(outboxTable.kind, "a2a_push"),
        eq(outboxTable.key, a2aPushOutboxKey(taskId, configId)),
      ),
    );
};

const timers = new Map<string, ReturnType<typeof setTimeout>>();

export const scheduleOutboxAttempt = (id: string, delayMs = 0): void => {
  const existing = timers.get(id);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(
    () => {
      timers.delete(id);
      void attemptOutboxRow(id).catch((error: unknown) => {
        logger.error(
          { outboxId: id, error: errorMessage(error) },
          "Outbox delivery attempt failed unexpectedly",
        );
      });
    },
    Math.max(0, delayMs),
  );
  timer.unref();
  timers.set(id, timer);
};

export const clearOutboxTimers = (): void => {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
};

export const retryDelayMs = (attempts: number): number =>
  Math.min(60 * 60 * 1000, 1000 * 2 ** Math.max(0, attempts - 1));

const enqueueRows = async (
  database: Executor,
  rows: OutboxInsert[],
): Promise<OutboxRow[]> => {
  if (rows.length === 0) return [];
  const inserted = await database
    .insert(outboxTable)
    .values(rows)
    .onConflictDoNothing()
    .returning();
  for (const row of inserted) {
    afterCommit(() => scheduleOutboxAttempt(row.id, 0));
  }
  return inserted;
};

export const webhookEventKey = (payload: WebhookEventPayload): string => {
  if (payload.event.startsWith("trigger_run.")) {
    const data = payload.data as { runId: string };
    return `${payload.event}:${data.runId}`;
  }
  const entity = webhookEventEntity(payload as EventTriggerEventPayload);
  const entityKey = entity.kind === "entity" ? entity.id : "shared";
  const state = createHash("sha256")
    .update(JSON.stringify(payload.data))
    .digest("hex");
  return `${payload.event}:${entityKey}:${state}`;
};

export const enqueueWebhookEvents = async (
  database: Executor,
  input: {
    orgId: string;
    workspaceId: string;
    payload: WebhookEventPayload;
    timestamp: string;
  },
): Promise<number> => {
  const { orgId, workspaceId, payload, timestamp } = input;
  const { event, data } = payload;
  const webhooks = await database
    .select()
    .from(webhookTable)
    .where(eq(webhookTable.workspaceId, workspaceId));
  if (webhooks.length === 0) return 0;

  const body = JSON.stringify({ event, timestamp, orgId, workspaceId, data });
  const eventKey = webhookEventKey(payload);
  const now = new Date(timestamp);
  const rows: OutboxInsert[] = [];
  for (const webhook of webhooks) {
    if (!webhook.enabled) continue;
    if (!webhook.events.includes(event)) continue;
    rows.push({
      id: nanoid(),
      kind: "webhook",
      key: `webhook:${webhook.id}:${eventKey}`,
      workspaceId,
      payload: {
        webhookId: webhook.id,
        configHash: webhookConfigHash(webhook),
        body,
        timestamp,
        event,
      } satisfies WebhookOutboxPayload,
      status: "pending",
      availableAt: now,
      expiresAt: new Date(now.getTime() + WEBHOOK_MAX_AGE_MS),
      createdAt: now,
    });
  }
  const inserted = await enqueueRows(database, rows);
  return inserted.length;
};

export const enqueueEventTriggerRow = async (
  database: Executor,
  input: {
    key: string;
    workspaceId: string;
    payload: EventTriggerOutboxPayload;
    availableAt: Date;
    expiresAt: Date;
    coalesced: boolean;
  },
): Promise<{ id: string; coalesced: boolean; eventsFolded: number }> => {
  const { key, workspaceId, payload, availableAt, expiresAt } = input;
  const [row] = await database
    .insert(outboxTable)
    .values({
      id: nanoid(),
      kind: "event_trigger",
      key,
      workspaceId,
      payload,
      status: "pending",
      availableAt,
      expiresAt,
    })
    .onConflictDoUpdate({
      target: outboxTable.key,
      targetWhere: sql`${outboxTable.kind} = 'event_trigger' and ${outboxTable.status} = 'pending'`,
      set: { payload, availableAt, expiresAt },
    })
    .returning();
  if (!row) throw new Error("Failed to enqueue an event-trigger outbox row");
  const delay = Math.max(0, availableAt.getTime() - Date.now());
  afterCommit(() => scheduleOutboxAttempt(row.id, delay));
  return {
    id: row.id,
    coalesced: input.coalesced,
    eventsFolded: payload.eventsFolded,
  };
};

export const enqueueA2aPushes = async (
  database: Executor,
  task: { id: string; chatId: string },
): Promise<OutboxRow[]> => {
  const [chat] = await database
    .select({ workspaceId: chatTable.workspaceId })
    .from(chatTable)
    .where(eq(chatTable.id, task.chatId))
    .limit(1);
  if (!chat) return [];
  const configs = await database
    .select({
      id: a2aPushConfigTable.id,
      url: a2aPushConfigTable.url,
      token: a2aPushConfigTable.token,
      authentication: a2aPushConfigTable.authentication,
    })
    .from(a2aPushConfigTable)
    .where(
      and(
        eq(a2aPushConfigTable.taskId, task.id),
        isNull(a2aPushConfigTable.notifiedAt),
        isNull(a2aPushConfigTable.failedAt),
      ),
    );
  const now = new Date();
  const allRows: OutboxInsert[] = configs.map((config) => ({
    id: nanoid(),
    kind: "a2a_push",
    key: a2aPushOutboxKey(task.id, config.id),
    workspaceId: chat.workspaceId,
    payload: {
      taskId: task.id,
      configId: config.id,
      configHash: a2aPushConfigHash(config),
    } satisfies A2aPushOutboxPayload,
    status: "pending",
    availableAt: now,
    expiresAt: new Date(now.getTime() + A2A_PUSH_MAX_AGE_MS),
    createdAt: now,
  }));
  if (allRows.length === 0) return [];
  const activeKeys = new Set(
    (
      await database
        .select({ key: outboxTable.key })
        .from(outboxTable)
        .where(
          and(
            eq(outboxTable.kind, "a2a_push"),
            inArray(outboxTable.status, ["pending", "processing"]),
            inArray(
              outboxTable.key,
              allRows.map((row) => row.key),
            ),
          ),
        )
    ).map(({ key }) => key),
  );
  const rows = allRows.filter((row) => !activeKeys.has(row.key));
  return enqueueRows(database, rows);
};

const taskRowNow = async (taskId: string): Promise<TaskRow | undefined> => {
  const [row] = await db
    .select()
    .from(a2aTaskTable)
    .where(eq(a2aTaskTable.id, taskId))
    .limit(1);
  return row;
};

export const pushRecordedEnd = async (row: TaskRow): Promise<void> => {
  try {
    const recorded = row.state ? row : await taskRowNow(row.id);
    if (!recorded?.state) return;
    await enqueueA2aPushes(db, recorded);
  } catch (error) {
    logger.error({ error, taskId: row.id }, "A2A push notification failed");
  }
};

const settleA2aConfig = async (
  payload: A2aPushOutboxPayload,
  values: { notifiedAt: Date } | { failedAt: Date },
): Promise<void> => {
  await db
    .update(a2aPushConfigTable)
    .set(values)
    .where(
      and(
        eq(a2aPushConfigTable.taskId, payload.taskId),
        eq(a2aPushConfigTable.id, payload.configId),
        isNull(a2aPushConfigTable.notifiedAt),
        isNull(a2aPushConfigTable.failedAt),
      ),
    );
};

const markA2aConfigFailed = async (payload: A2aPushOutboxPayload, at: Date) =>
  settleA2aConfig(payload, { failedAt: at });

const logDropped = (
  row: OutboxRow,
  reason: string,
  now: Date,
  message = "Dropped an outbox row",
): void => {
  const trigger =
    row.kind === "event_trigger"
      ? {
          triggerId: (row.payload as EventTriggerOutboxPayload).triggerId,
          event: (row.payload as EventTriggerOutboxPayload).event,
          workspaceId: row.workspaceId,
        }
      : {};
  logger.warn(
    {
      outboxId: row.id,
      kind: row.kind,
      key: row.key,
      ...trigger,
      attempts: row.attempts,
      expiresAt: row.expiresAt.toISOString(),
      reason,
      at: now.toISOString(),
    },
    message,
  );
};

const settleExpiredRow = async (
  row: OutboxRow,
  now: Date,
  reason: string,
): Promise<void> => {
  const dropped = await db
    .delete(outboxTable)
    .where(
      and(
        eq(outboxTable.id, row.id),
        inArray(outboxTable.status, ["pending", "processing"]),
      ),
    )
    .returning({ id: outboxTable.id });
  if (dropped.length === 0) return;
  if (row.kind === "a2a_push") {
    const payload = row.payload as A2aPushOutboxPayload;
    await markA2aConfigFailed(payload, now);
  }
  logDropped(row, reason, now, "Dropped an expired outbox row");
};

const claimRow = async (
  row: OutboxRow,
  now: Date,
): Promise<OutboxRow | undefined> => {
  const leaseUntil = new Date(
    now.getTime() + (row.kind === "a2a_push" ? PUSH_LEASE_MS : OUTBOX_LEASE_MS),
  );
  const claimable = and(
    eq(outboxTable.id, row.id),
    gt(outboxTable.expiresAt, now),
    row.status === "pending"
      ? and(
          eq(outboxTable.status, "pending"),
          lte(outboxTable.availableAt, now),
        )
      : and(
          eq(outboxTable.status, "processing"),
          row.leaseUntil
            ? eq(outboxTable.leaseUntil, row.leaseUntil)
            : isNull(outboxTable.leaseUntil),
        ),
  );
  const [claimed] = await db
    .update(outboxTable)
    .set({
      status: "processing",
      leaseUntil,
      attempts: row.attempts + 1,
      lastError: null,
    })
    .where(claimable)
    .returning();
  return claimed;
};

const leaseIsExpired = async (row: OutboxRow, now: Date): Promise<boolean> => {
  if (row.status !== "processing") return true;
  if (!row.leaseUntil || row.leaseUntil <= now) return true;
  if (row.kind !== "a2a_push") return false;
  const payload = row.payload as A2aPushOutboxPayload;
  const cutoff = new Date(now.getTime() - PUSH_LEASE_MS);
  const [config] = await db
    .select({ claimedAt: a2aPushConfigTable.claimedAt })
    .from(a2aPushConfigTable)
    .where(
      and(
        eq(a2aPushConfigTable.taskId, payload.taskId),
        eq(a2aPushConfigTable.id, payload.configId),
      ),
    )
    .limit(1);
  return !config?.claimedAt || config.claimedAt <= cutoff;
};

const claimedCondition = (claimed: OutboxRow) =>
  and(
    eq(outboxTable.id, claimed.id),
    eq(outboxTable.status, "processing"),
    claimed.leaseUntil
      ? eq(outboxTable.leaseUntil, claimed.leaseUntil)
      : isNull(outboxTable.leaseUntil),
  );

const deleteClaimedRow = async (
  executor: Executor,
  claimed: OutboxRow,
): Promise<boolean> => {
  const deleted = await executor
    .delete(outboxTable)
    .where(claimedCondition(claimed))
    .returning({ id: outboxTable.id });
  return deleted.length > 0;
};

const settleClaimed = (claimed: OutboxRow): Promise<boolean> =>
  deleteClaimedRow(db, claimed);

const updateClaimed = async (
  claimed: OutboxRow,
  values: Partial<OutboxInsert>,
): Promise<boolean> => {
  const updated = await db
    .update(outboxTable)
    .set(values)
    .where(claimedCondition(claimed))
    .returning({ id: outboxTable.id });
  return updated.length > 0;
};

const dropClaimedRow = async (
  claimed: OutboxRow,
  reason: string,
  at: Date,
  message?: string,
): Promise<void> => {
  if (await settleClaimed(claimed)) {
    logDropped(claimed, reason, at, message);
  }
};

const deliverWebhookRow = async (
  claimed: OutboxRow,
  clock: () => Date,
): Promise<void> => {
  const payload = claimed.payload as WebhookOutboxPayload;
  const [webhook] = await db
    .select()
    .from(webhookTable)
    .where(eq(webhookTable.id, payload.webhookId))
    .limit(1);
  if (!webhook || webhook.workspaceId !== claimed.workspaceId) {
    await dropClaimedRow(claimed, "webhook_missing", clock());
    return;
  }
  if (!webhook.enabled) {
    await dropClaimedRow(claimed, "webhook_disabled", clock());
    return;
  }
  if (webhookConfigHash(webhook) !== payload.configHash) {
    await dropClaimedRow(claimed, "webhook_changed", clock());
    return;
  }
  const outcome = await deliverWebhook(
    webhook.url,
    payload.body,
    webhook.signingSecret,
    payload.timestamp,
    webhook.headers,
  );
  const now = clock();
  if (outcome === "delivered") {
    await settleClaimed(claimed);
    return;
  }
  if (now >= claimed.expiresAt) {
    await dropClaimedRow(
      claimed,
      outcome,
      now,
      "Dropped an expired outbox row",
    );
    return;
  }
  const delay = retryDelayMs(claimed.attempts);
  const availableAt = new Date(
    Math.min(claimed.expiresAt.getTime(), now.getTime() + delay),
  );
  await updateClaimed(claimed, {
    status: "pending",
    availableAt,
    leaseUntil: null,
    lastError: outcome,
  });
};

const deliverEventTriggerRow = async (
  row: OutboxRow,
  clock: () => Date,
): Promise<void> => {
  const payload = row.payload as EventTriggerOutboxPayload;
  const baseLog = {
    event: payload.event,
    workspaceId: payload.workspaceId,
    triggerId: payload.triggerId,
    triggerAgentId: payload.triggerAgentId,
    causingAgents: payload.causingAgents,
    originatingTriggerId: payload.originatingTriggerId,
  };
  const logDecision = (
    decision:
      | "fired"
      | "skipped_self_actor"
      | "queued"
      | "suppressed"
      | "skipped_inactive",
  ): void => {
    logger.info({ ...baseLog, decision }, "Event trigger dispatch decision");
  };

  let fresh: typeof triggerTable.$inferSelect | undefined;
  try {
    [fresh] = await db
      .select()
      .from(triggerTable)
      .where(eq(triggerTable.id, payload.triggerId))
      .limit(1);
  } catch (error) {
    await dropClaimedRow(row, "liveness_failed", clock());
    logger.error(
      { triggerId: payload.triggerId, error: errorMessage(error) },
      "Trigger liveness re-check failed; dropping debounced trigger",
    );
    return;
  }
  if (!fresh || !fresh.enabled) {
    const settled = await settleClaimed(row);
    if (!settled) return;
    logger.info(
      { triggerId: payload.triggerId, exists: Boolean(fresh) },
      "Skipping debounced event trigger: disabled or deleted",
    );
    logDecision("skipped_inactive");
    return;
  }

  let markRecorded!: () => void;
  const recorded = new Promise<void>((resolve) => {
    markRecorded = resolve;
  });
  // why: waiting for the whole run would hold the sweep for its lifetime; settle stops at the recorded run
  const outcomePromise = withEventRunHooks(
    {
      onRunRecorded: async (tx) => {
        const deleted = await deleteClaimedRow(tx, row);
        if (!deleted) {
          throw new Error("Outbox row is no longer claimed by this attempt");
        }
      },
      onRunCommitted: markRecorded,
    },
    async () =>
      fireTrigger(fresh, {
        kind: "event",
        payload: payload.eventContext.payload,
        entityId: payload.eventContext.entityId,
      }),
  ).then(
    (outcome) => ({ kind: "settled" as const, outcome }),
    (error: unknown) => ({ kind: "failed" as const, error }),
  );
  const first = await Promise.race([
    recorded.then(() => ({ kind: "recorded" as const })),
    outcomePromise,
  ]);
  if (first.kind === "recorded") {
    logDecision("fired");
    void outcomePromise.then((result) => {
      if (result.kind === "settled") {
        if (result.outcome === "suppressed") logDecision("suppressed");
      } else {
        logger.error(
          { triggerId: payload.triggerId, error: errorMessage(result.error) },
          "Event trigger dispatch failed unexpectedly",
        );
      }
    });
    return;
  }
  if (
    first.kind === "settled" &&
    (first.outcome === "ran" || first.outcome === "suppressed")
  ) {
    // why: a stubbed or short-circuited fireTrigger may finish without running the sink hooks
    const settled = await settleClaimed(row);
    if (!settled) return;
    logDecision("fired");
    if (first.outcome === "suppressed") logDecision("suppressed");
    return;
  }
  const failed =
    first.kind === "failed"
      ? errorMessage(first.error)
      : "event_trigger_failed";
  await updateClaimed(row, {
    status: "pending",
    availableAt: clock(),
    leaseUntil: null,
    lastError: failed,
  });
  if (first.kind === "failed") {
    logger.error(
      { triggerId: payload.triggerId, error: failed },
      "Event trigger dispatch failed unexpectedly",
    );
  }
};

const reservePushes = async (
  taskId: string,
  wanted: number,
): Promise<number> => {
  for (let attempt = 0; attempt <= MAX_PUSHES_PER_TASK; attempt++) {
    const [task] = await db
      .select({ pushCount: a2aTaskTable.pushCount })
      .from(a2aTaskTable)
      .where(eq(a2aTaskTable.id, taskId))
      .limit(1);
    if (!task) return 0;
    const granted = Math.min(wanted, MAX_PUSHES_PER_TASK - task.pushCount);
    if (granted <= 0) return 0;
    const reserved = await db
      .update(a2aTaskTable)
      .set({ pushCount: task.pushCount + granted })
      .where(
        and(
          eq(a2aTaskTable.id, taskId),
          eq(a2aTaskTable.pushCount, task.pushCount),
        ),
      )
      .returning({ id: a2aTaskTable.id });
    if (reserved.length > 0) return granted;
  }
  return 0;
};

const refundPush = async (taskId: string): Promise<void> => {
  for (let attempt = 0; attempt <= MAX_PUSHES_PER_TASK; attempt++) {
    const [task] = await db
      .select({ pushCount: a2aTaskTable.pushCount })
      .from(a2aTaskTable)
      .where(eq(a2aTaskTable.id, taskId))
      .limit(1);
    if (!task || task.pushCount <= 0) return;
    const refunded = await db
      .update(a2aTaskTable)
      .set({ pushCount: task.pushCount - 1 })
      .where(
        and(
          eq(a2aTaskTable.id, taskId),
          eq(a2aTaskTable.pushCount, task.pushCount),
        ),
      )
      .returning({ id: a2aTaskTable.id });
    if (refunded.length > 0) return;
  }
};

const deliverA2aPushRow = async (
  claimed: OutboxRow,
  clock: () => Date,
  refundStaleReservation: boolean,
): Promise<void> => {
  const payload = claimed.payload as A2aPushOutboxPayload;
  const now = clock();
  const [config] = await db
    .select()
    .from(a2aPushConfigTable)
    .where(
      and(
        eq(a2aPushConfigTable.taskId, payload.taskId),
        eq(a2aPushConfigTable.id, payload.configId),
      ),
    )
    .limit(1);
  if (refundStaleReservation) await refundPush(payload.taskId);
  if (!config) {
    await dropClaimedRow(claimed, "config_missing", now);
    return;
  }
  if (config.notifiedAt || config.failedAt) {
    await dropClaimedRow(claimed, "config_settled", now);
    return;
  }
  if (a2aPushConfigHash(config) !== payload.configHash) {
    await dropClaimedRow(claimed, "config_changed", now);
    return;
  }

  const [claimedConfig] = await db
    .update(a2aPushConfigTable)
    .set({ claimedAt: now })
    .where(
      and(
        eq(a2aPushConfigTable.taskId, payload.taskId),
        eq(a2aPushConfigTable.id, payload.configId),
        isNull(a2aPushConfigTable.notifiedAt),
        isNull(a2aPushConfigTable.failedAt),
      ),
    )
    .returning({ id: a2aPushConfigTable.id });
  if (!claimedConfig) {
    await dropClaimedRow(claimed, "config_settled", now);
    return;
  }

  const current = await taskRowNow(payload.taskId);
  if (!current || !current.state || !(await taskIsLive(current))) {
    logger.info(
      { taskId: payload.taskId },
      "A2A Task's access was cut off; dropping its push notifications",
    );
    const at = clock();
    await markA2aConfigFailed(payload, at);
    await dropClaimedRow(claimed, "access_cut_off", at);
    return;
  }

  const granted = await reservePushes(payload.taskId, 1);
  if (granted === 0) {
    logger.warn(
      { taskId: payload.taskId },
      "A2A Task has sent all its push notifications; dropping the rest",
    );
    const at = clock();
    await markA2aConfigFailed(payload, at);
    await dropClaimedRow(claimed, "push_budget_exhausted", at);
    return;
  }

  const task = await readRecordedTask({ ...current, state: current.state });
  const outcome = await withPushSlot(() =>
    postWithRetries({
      url: config.url,
      body: JSON.stringify(
        StreamResponse.toJSON({ payload: { $case: "task", value: task } }),
      ),
      headers: {
        "Content-Type": A2A_CONTENT_TYPE,
        ...(config.authentication?.credentials
          ? {
              Authorization: `${config.authentication.scheme} ${config.authentication.credentials}`,
            }
          : {}),
        ...(config.token ? { "X-A2A-Notification-Token": config.token } : {}),
      },
      label: "A2A push notification",
      allowPrivateNetworks: env().A2A_PUSH_ALLOW_PRIVATE_NETWORKS,
    }),
  );
  const settledAt = clock();
  if (outcome === "delivered") {
    await settleA2aConfig(payload, { notifiedAt: settledAt });
    await settleClaimed(claimed);
    return;
  }
  if (outcome === "refused") {
    await settleA2aConfig(payload, { failedAt: settledAt });
    await dropClaimedRow(claimed, "refused", settledAt);
    return;
  }

  await refundPush(payload.taskId);
  await updateClaimed(claimed, { lastError: "unknown" });
};

const deliverClaimedRow = async (
  claimed: OutboxRow,
  clock: () => Date,
  refundStaleReservation: boolean,
): Promise<void> => {
  if (claimed.kind === "webhook") return deliverWebhookRow(claimed, clock);
  if (claimed.kind === "event_trigger") {
    return deliverEventTriggerRow(claimed, clock);
  }
  return deliverA2aPushRow(claimed, clock, refundStaleReservation);
};

export const attemptOutboxRow = async (
  id: string,
  now: Date = new Date(),
): Promise<void> => {
  // why: one row's lease and expiry use the moment that row is processed, not the moment the sweep began
  const base = now.getTime();
  const started = Date.now();
  const clock = () =>
    new Date(base + Math.floor((Date.now() - started) / 1000) * 1000);
  const [row] = await db
    .select()
    .from(outboxTable)
    .where(eq(outboxTable.id, id))
    .limit(1);
  if (!row) return;
  if (row.status === "delivered" || row.status === "dropped") return;
  const at = clock();
  if (row.expiresAt <= at) {
    await settleExpiredRow(row, at, "expired");
    return;
  }
  if (row.status === "pending" && row.availableAt > at) return;
  if (row.status === "processing" && !(await leaseIsExpired(row, at))) return;
  const refundStaleReservation =
    row.kind === "a2a_push" &&
    row.status === "processing" &&
    row.lastError !== "unknown";
  const claimed = await claimRow(row, at);
  if (!claimed) return;
  await deliverClaimedRow(claimed, clock, refundStaleReservation);
};

export const sweepOutbox = async (now: Date = new Date()): Promise<void> => {
  const base = now.getTime();
  const realStart = Date.now();
  // why: row times advance as the sweep works, in whole seconds so sub-second DB overhead does not cross a boundary
  const clock = () =>
    new Date(base + Math.floor((Date.now() - realStart) / 1000) * 1000);
  try {
    const dueNow = clock();
    const expired = await db
      .select({ id: outboxTable.id })
      .from(outboxTable)
      .where(
        and(
          inArray(outboxTable.status, ["pending", "processing"]),
          lte(outboxTable.expiresAt, dueNow),
          or(
            eq(outboxTable.status, "pending"),
            isNull(outboxTable.leaseUntil),
            lte(outboxTable.leaseUntil, dueNow),
          ),
        ),
      )
      .limit(100);

    const pendingDue = await db
      .select({ id: outboxTable.id })
      .from(outboxTable)
      .where(
        and(
          eq(outboxTable.status, "pending"),
          lte(outboxTable.availableAt, dueNow),
          gt(outboxTable.expiresAt, dueNow),
        ),
      )
      .orderBy(asc(outboxTable.availableAt))
      .limit(100);

    const staleProcessing = await db
      .select({ id: outboxTable.id })
      .from(outboxTable)
      .where(
        and(
          eq(outboxTable.status, "processing"),
          gt(outboxTable.expiresAt, dueNow),
          or(
            isNull(outboxTable.leaseUntil),
            lte(outboxTable.leaseUntil, dueNow),
            eq(outboxTable.kind, "a2a_push"),
          ),
        ),
      )
      .limit(100);

    const ids = [
      ...new Set([
        ...expired.map(({ id }) => id),
        ...pendingDue.map(({ id }) => id),
        ...staleProcessing.map(({ id }) => id),
      ]),
    ];
    if (ids.length === 0) return;

    const deadline = Date.now() + OUTBOX_SWEEP_BUDGET_MS;
    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (Date.now() < deadline) {
        const id = ids[cursor++];
        if (!id) return;
        try {
          await attemptOutboxRow(id, clock());
        } catch (error) {
          logger.error(
            { outboxId: id, error: errorMessage(error) },
            "Outbox sweep row failed",
          );
        }
      }
    };
    let budgetTimer: ReturnType<typeof setTimeout> | undefined;
    const budget = new Promise<void>((resolve) => {
      budgetTimer = setTimeout(resolve, Math.max(0, deadline - Date.now()));
      budgetTimer.unref();
    });
    try {
      await Promise.race([
        Promise.all(
          Array.from(
            { length: Math.min(OUTBOX_SWEEP_CONCURRENCY, ids.length) },
            () => worker(),
          ),
        ),
        budget,
      ]);
    } finally {
      if (budgetTimer) clearTimeout(budgetTimer);
    }
  } catch (error) {
    logger.error({ error: errorMessage(error) }, "Outbox sweep failed");
  }
};
