import { randomUUID } from "node:crypto";
import { and, asc, count, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { TaskPushNotificationConfig } from "@a2a-js/sdk";
import { RequestMalformedError, TaskNotFoundError } from "@a2a-js/sdk/errors";
import { db } from "../index.ts";
import {
  a2aPushConfig as a2aPushConfigTable,
  a2aTask as a2aTaskTable,
  type A2aPushAuthentication,
} from "../db/schema.ts";
import type { A2aCaller } from "./a2a-task.ts";
import { findA2aTask, taskHasEnded, type TaskRow } from "./a2a-task-state.ts";
import { oneRow } from "../db/one-row.ts";
import { transactionWithExecutor } from "../db/executor-context.ts";
import {
  a2aPushConfigHash,
  discardA2aPushOutboxRows,
  enqueueA2aPushes,
  MAX_CONCURRENT_PUSHES,
  MAX_PUSHES_PER_TASK,
  PUSH_LEASE_MS,
  pushRecordedEnd,
} from "./outbox.ts";

export {
  MAX_CONCURRENT_PUSHES,
  MAX_PUSHES_PER_TASK,
  PUSH_LEASE_MS,
  pushRecordedEnd,
};

type PushConfigRow = typeof a2aPushConfigTable.$inferSelect;

const configKey = (taskId: string, id: string) =>
  and(eq(a2aPushConfigTable.taskId, taskId), eq(a2aPushConfigTable.id, id));

export const pushPending = () =>
  and(
    isNull(a2aPushConfigTable.notifiedAt),
    isNull(a2aPushConfigTable.failedAt),
  );

export const pushLeaseExpired = () =>
  or(
    isNull(a2aPushConfigTable.claimedAt),
    lt(a2aPushConfigTable.claimedAt, new Date(Date.now() - PUSH_LEASE_MS)),
  );

const MAX_PUSH_CONFIGS_PER_TASK = 5;

const AUTH_SCHEME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const hasControlChar = (value: string) =>
  [...value].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);

type CheckedPushConfig = {
  id: string;
  url: string;
  token: string | null;
  authentication: A2aPushAuthentication | null;
};

const isHttpUrl = (value: string) => {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") && !!url.hostname
    );
  } catch {
    return false;
  }
};

export const checkPushConfig = (
  config: TaskPushNotificationConfig,
): CheckedPushConfig => {
  if (!config.url || !isHttpUrl(config.url)) {
    throw new RequestMalformedError(
      "A push notification config needs an http or https url",
    );
  }
  const auth = config.authentication;
  if (auth?.credentials && !auth.scheme) {
    throw new RequestMalformedError(
      "Push notification credentials need a scheme",
    );
  }
  if (
    (auth?.scheme && !AUTH_SCHEME.test(auth.scheme)) ||
    (auth?.credentials && hasControlChar(auth.credentials)) ||
    hasControlChar(config.token)
  ) {
    throw new RequestMalformedError(
      "Push notification credentials must be valid HTTP header values",
    );
  }
  return {
    id: config.id,
    url: config.url,
    token: config.token || null,
    authentication: auth?.scheme
      ? {
          scheme: auth.scheme,
          ...(auth.credentials ? { credentials: auth.credentials } : {}),
        }
      : null,
  };
};

export const storePushConfig = async (
  task: TaskRow,
  config: CheckedPushConfig,
): Promise<PushConfigRow> => {
  const values = {
    url: config.url,
    token: config.token,
    authentication: config.authentication,
  };
  const ended = await taskHasEnded(task);
  const urlLocked = () =>
    new RequestMalformedError(
      "A push notification config's url can't change once its Task has ended",
    );
  const row = await transactionWithExecutor(db, async (tx) => {
    // why: the Task row is the per-Task mutex, so racing registrations can't both pass the cap
    await tx
      .select({ id: a2aTaskTable.id })
      .from(a2aTaskTable)
      .where(eq(a2aTaskTable.id, task.id))
      .for("update");
    const [existing] = await tx
      .select()
      .from(a2aPushConfigTable)
      .where(
        config.id
          ? configKey(task.id, config.id)
          : and(
              eq(a2aPushConfigTable.taskId, task.id),
              eq(a2aPushConfigTable.url, config.url),
            ),
      )
      .limit(1);
    if (existing) {
      if (
        existing.url !== config.url &&
        (ended || existing.notifiedAt || existing.failedAt)
      ) {
        throw urlLocked();
      }
      const changed = a2aPushConfigHash(existing) !== a2aPushConfigHash(values);
      const [updated] = await tx
        .update(a2aPushConfigTable)
        .set(values)
        .where(configKey(task.id, existing.id))
        .returning();
      if (!updated) {
        throw new TaskNotFoundError("Push notification config not found");
      }
      if (changed) {
        await discardA2aPushOutboxRows(tx, task.id, existing.id);
      }
      if (task.state && !updated.notifiedAt && !updated.failedAt) {
        await enqueueA2aPushes(tx, task);
      }
      return updated;
    }

    const { n } = oneRow(
      await tx
        .select({ n: count() })
        .from(a2aPushConfigTable)
        .where(eq(a2aPushConfigTable.taskId, task.id)),
    );
    if (n >= MAX_PUSH_CONFIGS_PER_TASK) {
      throw new RequestMalformedError(
        `A Task takes at most ${MAX_PUSH_CONFIGS_PER_TASK} push notification configs`,
      );
    }
    const [inserted] = await tx
      .insert(a2aPushConfigTable)
      .values({ id: config.id || randomUUID(), taskId: task.id, ...values })
      .onConflictDoUpdate({
        target: [a2aPushConfigTable.taskId, a2aPushConfigTable.id],
        set: values,
        setWhere: or(
          and(
            isNull(a2aPushConfigTable.notifiedAt),
            isNull(a2aPushConfigTable.failedAt),
          ),
          sql`${a2aPushConfigTable.url} = excluded.url`,
        ),
      })
      .returning();
    if (!inserted) throw urlLocked();
    if (task.state && !inserted.notifiedAt && !inserted.failedAt) {
      await discardA2aPushOutboxRows(tx, task.id, inserted.id);
      await enqueueA2aPushes(tx, task);
    }
    return inserted;
  });
  if (!task.state && !row.notifiedAt && !row.failedAt) {
    void pushRecordedEnd(task);
  }
  return row;
};

const toWire = (row: PushConfigRow): TaskPushNotificationConfig => ({
  tenant: "",
  id: row.id,
  taskId: row.taskId,
  url: row.url,
  token: "",
  authentication: row.authentication
    ? { scheme: row.authentication.scheme, credentials: "" }
    : undefined,
});

const requireConfigId = (id: string) => {
  if (!id) {
    throw new RequestMalformedError(
      "A push notification config id is required",
    );
  }
};

export const createA2aPushConfig = async (
  caller: A2aCaller,
  params: TaskPushNotificationConfig,
): Promise<TaskPushNotificationConfig> => {
  const task = await findA2aTask(caller, params.taskId);
  return toWire(await storePushConfig(task, checkPushConfig(params)));
};

export const getA2aPushConfig = async (
  caller: A2aCaller,
  params: { taskId: string; id: string },
): Promise<TaskPushNotificationConfig> => {
  const task = await findA2aTask(caller, params.taskId);
  requireConfigId(params.id);
  const [row] = await db
    .select()
    .from(a2aPushConfigTable)
    .where(configKey(task.id, params.id))
    .limit(1);
  // why: A2A has no missing-config error; the SDK's own handler answers this one too
  if (!row) throw new TaskNotFoundError("Push notification config not found");
  return toWire(row);
};

export const listA2aPushConfigs = async (
  caller: A2aCaller,
  params: { taskId: string },
) => {
  const task = await findA2aTask(caller, params.taskId);
  const rows = await db
    .select()
    .from(a2aPushConfigTable)
    .where(eq(a2aPushConfigTable.taskId, task.id))
    .orderBy(asc(a2aPushConfigTable.createdAt));
  return { configs: rows.map(toWire), nextPageToken: "" };
};

export const deleteA2aPushConfig = async (
  caller: A2aCaller,
  params: { taskId: string; id: string },
): Promise<void> => {
  const task = await findA2aTask(caller, params.taskId);
  requireConfigId(params.id);
  await transactionWithExecutor(db, async (tx) => {
    await tx.delete(a2aPushConfigTable).where(configKey(task.id, params.id));
    await discardA2aPushOutboxRows(tx, task.id, params.id);
  });
};
