import { sql } from "drizzle-orm";
import type { db } from "../index.ts";
import type { Tx } from "../index.ts";
import { logger } from "../logger.ts";
import { errorMessage } from "../utils/error-message.ts";

export type Database = typeof db;

declare const followUpTransaction: unique symbol;

// why: branded so a plain Tx or the database handle cannot be passed where queued work must commit with the transaction
export type FollowUpTx = Tx & { readonly [followUpTransaction]: true };

type FollowUpWork = () => void | Promise<void>;
type Queue = { work: FollowUpWork[] };

const queues = new WeakMap<object, Queue>();

const runQueued = async (queue: Queue): Promise<void> => {
  const work = queue.work.splice(0);
  for (const followUp of work) {
    try {
      await followUp();
    } catch (error) {
      logger.error(
        { error: errorMessage(error) },
        "Follow-up work failed after commit",
      );
    }
  }
};

export const transactionWithFollowUp = async <T>(
  database: Database | FollowUpTx,
  work: (transaction: FollowUpTx) => Promise<T>,
): Promise<T> => {
  const existing = queues.get(database);
  if (existing) return work(database as FollowUpTx);

  const queue: Queue = { work: [] };
  let result: T;
  try {
    result = await database.transaction(async (tx) => {
      const transaction = tx as unknown as FollowUpTx;
      queues.set(transaction, queue);
      try {
        return await work(transaction);
      } finally {
        queues.delete(transaction);
      }
    });
  } catch (error) {
    queue.work.length = 0;
    throw error;
  }
  await runQueued(queue);
  return result;
};

export const afterCommit = (
  transaction: FollowUpTx,
  followUp: FollowUpWork,
): void => {
  const queue = queues.get(transaction);
  if (!queue) {
    throw new Error("afterCommit requires an open follow-up transaction");
  }
  queue.work.push(followUp);
};

let savepointCounter = 0;

export type SavepointResult = { ok: true } | { ok: false; error: unknown };

// why: isolates work in a savepoint so its error rolls back only its statements and queued follow-up work
export const withSavepoint = async (
  transaction: FollowUpTx,
  work: () => Promise<void>,
): Promise<SavepointResult> => {
  const queue = queues.get(transaction);
  if (!queue) {
    throw new Error("withSavepoint requires an open follow-up transaction");
  }
  const savepoint = `platypus_sp_${++savepointCounter}`;
  await transaction.execute(sql.raw(`savepoint ${savepoint}`));
  const checkpoint = queue.work.length;
  try {
    await work();
  } catch (error) {
    await transaction.execute(sql.raw(`rollback to savepoint ${savepoint}`));
    await transaction.execute(sql.raw(`release savepoint ${savepoint}`));
    queue.work.length = checkpoint;
    return { ok: false, error };
  }
  await transaction.execute(sql.raw(`release savepoint ${savepoint}`));
  return { ok: true };
};
