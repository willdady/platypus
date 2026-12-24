import {
  and,
  eq,
  getTableColumns,
  isNotNull,
  isNull,
  ne,
  or,
} from "drizzle-orm";
import type { Task } from "@a2a-js/sdk";
import { db, type Tx } from "../index.ts";
import { transactionWithExecutor } from "../db/executor-context.ts";
import {
  a2aPushConfig as a2aPushConfigTable,
  a2aTask as a2aTaskTable,
  agentSession as agentSessionTable,
  type A2aTaskEndState,
} from "../db/schema.ts";
import { logger } from "../logger.ts";
import { cancelRun } from "../runs/run-cancel.ts";
import type { RunStatus } from "../runs/types.ts";
import {
  bareReading,
  currentTurnId,
  deriveStatus,
  END_OF_RUN,
  findTokenTaskReading,
  firstReply,
  readingOf,
  readTaskRows,
  readWithStatus,
  recordedStatus,
  isTerminal,
  type Executor,
  type TaskReading,
  type TaskRow,
  type TaskStatus,
} from "./a2a-task-state.ts";
import { pushLeaseExpired, pushPending, pushRecordedEnd } from "./a2a-push.ts";
import { enqueueA2aPushes, sweepOutbox } from "./outbox.ts";

const writeEnd = async (
  executor: Executor,
  agentSessionId: string,
  messageId: string,
  state: A2aTaskEndState,
  options: { clearCanceledAt: boolean },
): Promise<TaskRow | undefined> => {
  // why: the run a cancel was owed to has ended, so the sweep owes it nothing more; a fallback claim that may race a cancel leaves the marker for the sweep
  if (options.clearCanceledAt) {
    await executor
      .update(a2aTaskTable)
      .set({ canceledAt: null })
      .where(
        and(
          eq(a2aTaskTable.agentSessionId, agentSessionId),
          eq(a2aTaskTable.messageId, messageId),
        ),
      );
  }
  const replyId =
    (await firstReply(agentSessionId, messageId, executor)) ?? null;
  const [recorded] = await executor
    .update(a2aTaskTable)
    .set({ state, replyId, statusAt: new Date() })
    .where(
      and(
        eq(a2aTaskTable.agentSessionId, agentSessionId),
        eq(a2aTaskTable.messageId, messageId),
        isNull(a2aTaskTable.state),
      ),
    )
    .returning();
  if (recorded) await enqueueA2aPushes(executor, recorded);
  return recorded;
};

const recordEnd = async (
  agentSessionId: string,
  messageId: string,
  state: A2aTaskEndState,
  options: { clearCanceledAt: boolean },
): Promise<TaskRow | undefined> =>
  transactionWithExecutor(db, (tx) =>
    writeEnd(tx, agentSessionId, messageId, state, options),
  );

export const endTurnIn = async (
  tx: Tx,
  agentSessionId: string,
  turnId: string,
  status: RunStatus,
): Promise<TaskRow | undefined> => {
  const state = END_OF_RUN[status];
  return state
    ? writeEnd(tx, agentSessionId, turnId, state, { clearCanceledAt: true })
    : undefined;
};

const settle = async (
  task: TaskRow,
  state: A2aTaskEndState,
): Promise<TaskStatus> => {
  const recorded = await recordEnd(task.agentSessionId, task.messageId, state, {
    clearCanceledAt: true,
  });
  if (recorded) return recordedStatus({ ...recorded, state });
  const [row] = await db
    .select()
    .from(a2aTaskTable)
    .where(eq(a2aTaskTable.id, task.id))
    .limit(1);
  return recordedStatus({ ...(row ?? task), state: row?.state ?? state });
};

export const statusOf = async (task: TaskReading): Promise<TaskStatus> => {
  const derived = deriveStatus(task);
  return "unrecordedEnd" in derived
    ? settle(task, derived.unrecordedEnd)
    : derived.status;
};

const readReading = async (task: TaskReading): Promise<Task> =>
  readWithStatus(task, await statusOf(task));

export const taskStatus = async (task: TaskRow): Promise<TaskStatus> =>
  statusOf(task.state ? bareReading(task) : await readingOf(task));

export const readTask = async (task: TaskRow): Promise<Task> =>
  task.state ? readReading(bareReading(task)) : readTaskAfresh(task);

export const readTaskAfresh = async (task: TaskRow): Promise<Task> =>
  readReading(await readingOf(task));

// why: the stream's authoritative terminal write never landed inside the poll window, so record failed to make the Task row and every reader agree, then return that authoritative Task. The fallback must not clear a concurrent cancel's canceledAt marker.
export const failStalledTask = async (task: TaskRow): Promise<Task> => {
  const claimed = await recordEnd(
    task.agentSessionId,
    task.messageId,
    "failed",
    {
      clearCanceledAt: false,
    },
  );
  // why: a Task settled as failed can no longer be canceled, so stop its turn's run rather than let it keep spending under a terminal Task
  if (claimed) {
    await cancelRun(task.agentSessionId, { turnId: task.messageId }).catch(
      (error: unknown) =>
        logger.error(
          { error, taskId: task.id },
          "Stopping the run of a stalled A2A Task failed",
        ),
    );
  }
  return readTaskAfresh(task);
};

export const readTokenTask = async (
  owner: { endpointId: string; tokenId: string },
  taskId: string,
): Promise<Task> => readReading(await findTokenTaskReading(owner, taskId));

const pushEnd = async (task: TaskRow): Promise<void> => {
  try {
    await taskStatus(task);
  } catch (error) {
    logger.error({ error, taskId: task.id }, "A2A push notification failed");
    return;
  }
  await pushRecordedEnd(task);
};

const pushOwedInAgentSession = async (
  agentSessionId: string,
): Promise<void> => {
  try {
    const tasks: TaskRow[] = await db
      .selectDistinct(getTableColumns(a2aTaskTable))
      .from(a2aTaskTable)
      .innerJoin(
        a2aPushConfigTable,
        eq(a2aPushConfigTable.taskId, a2aTaskTable.id),
      )
      .where(
        and(eq(a2aTaskTable.agentSessionId, agentSessionId), pushPending()),
      );
    await Promise.all(tasks.map(pushEnd));
  } catch (error) {
    logger.error({ error, agentSessionId }, "A2A push notification failed");
  }
};

export const turnEnded = async ({
  agentSessionId,
  turnId,
  status,
}: {
  agentSessionId: string;
  turnId?: string | null;
  status: RunStatus;
}): Promise<void> => {
  try {
    // why: an explicit null is a pinned recovery that could not resolve its leaf; never re-read the current turn and fail a newer Task
    const turn =
      turnId === undefined ? await currentTurnId(agentSessionId) : turnId;
    const state = END_OF_RUN[status];
    if (turn && state)
      await recordEnd(agentSessionId, turn, state, { clearCanceledAt: true });
  } catch (error) {
    logger.error(
      { error, agentSessionId },
      "Recording an A2A Task's end failed",
    );
  }
  await pushOwedInAgentSession(agentSessionId);
};

const MISSED_SWEEP_LIMIT = 100;

// why: a Task whose Session row is gone has stopped too, and derives the end a null Session status gives
const agentSessionStopped = () =>
  or(isNull(agentSessionTable.status), ne(agentSessionTable.status, "running"));

// why: a crash can lose a run's end; record it here once its Session stops, so no reader derives it
const recordMissedEnds = async (): Promise<void> => {
  const tasks = await readTaskRows(
    and(isNull(a2aTaskTable.state), agentSessionStopped()),
    { limit: MISSED_SWEEP_LIMIT },
  );
  for (const task of tasks) await statusOf(task);
};

const pushMissedEnds = async (): Promise<void> => {
  const rows = await db
    .select()
    .from(a2aTaskTable)
    .innerJoin(
      a2aPushConfigTable,
      eq(a2aPushConfigTable.taskId, a2aTaskTable.id),
    )
    .innerJoin(
      agentSessionTable,
      eq(agentSessionTable.id, a2aTaskTable.agentSessionId),
    )
    .where(
      and(
        pushPending(),
        pushLeaseExpired(),
        or(isNotNull(a2aTaskTable.state), agentSessionStopped()),
      ),
    )
    .limit(MISSED_SWEEP_LIMIT);
  const tasks = new Map(rows.map(({ a2a_task }) => [a2a_task.id, a2a_task]));
  for (const task of tasks.values()) void pushEnd(task);
};

export const sweepMissedEnds = async ({
  sweepOutbox: sweepOutboxToo = true,
}: { sweepOutbox?: boolean } = {}): Promise<void> => {
  try {
    await recordMissedEnds();
  } catch (error) {
    logger.error({ error }, "Recording missed A2A Task ends failed");
  }
  try {
    await pushMissedEnds();
  } catch (error) {
    logger.error({ error }, "Sweeping for missed A2A pushes failed");
  }
  if (sweepOutboxToo) await sweepOutbox();
};

export const cancelTask = async (
  task: TaskRow,
): Promise<TaskRow | undefined> => {
  const read = await readTask(task);
  if (isTerminal(read)) return undefined;

  const canceledAt = new Date();
  const claimed = await transactionWithExecutor(db, async (tx) => {
    // why: Session row locked first, so a run's terminal write lands wholly before or after the claim
    const [agentSession] = await tx
      .select({ status: agentSessionTable.status })
      .from(agentSessionTable)
      .where(eq(agentSessionTable.id, task.agentSessionId))
      .for("update");
    if (agentSession?.status !== "running") return undefined;
    if ((await currentTurnId(task.agentSessionId, tx)) !== task.messageId) {
      return undefined;
    }
    const [row] = await tx
      .update(a2aTaskTable)
      .set({ state: "canceled", canceledAt, statusAt: canceledAt })
      .where(and(eq(a2aTaskTable.id, task.id), isNull(a2aTaskTable.state)))
      .returning();
    if (row) await enqueueA2aPushes(tx, row);
    return row;
  });
  if (!claimed) return undefined;

  // why: the cancel names the turn it claimed, so no run of a later turn is stopped
  await cancelRun(task.agentSessionId, { turnId: task.messageId }).catch(
    (error: unknown) =>
      logger.error({ error, taskId: task.id }, "Sending an A2A cancel failed"),
  );
  void pushOwedInAgentSession(task.agentSessionId);
  return claimed;
};
