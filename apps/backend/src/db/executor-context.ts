import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "drizzle-orm";
import { db, type Executor } from "../index.ts";

type Context = {
  executor: Executor;
  afterCommit: (() => void)[];
};

const storage = new AsyncLocalStorage<Context>();

const isPromiseLike = <T>(value: T): value is T & PromiseLike<unknown> =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as unknown as PromiseLike<unknown>).then === "function";

const runInContext = <T>(context: Context, fn: () => T): T => {
  const result = storage.run(context, fn);
  const flush = () => {
    for (const callback of context.afterCommit) callback();
    context.afterCommit.length = 0;
  };
  if (isPromiseLike(result)) {
    return result.then(
      (value) => {
        flush();
        return value;
      },
      (error: unknown) => {
        throw error;
      },
    ) as T;
  }
  flush();
  return result;
};

export const withExecutor = <T>(executor: Executor, fn: () => T): T => {
  const existing = storage.getStore();
  if (existing?.executor === executor) return fn();
  return runInContext({ executor, afterCommit: [] }, fn);
};

type Transactional<Tx> = {
  transaction: <T>(callback: (tx: Tx) => Promise<T>) => Promise<T>;
};

// why: callbacks fire only after commit, never on rollback.
export const transactionWithExecutor = async <Tx, T>(
  database: Transactional<Tx>,
  work: (tx: Tx) => Promise<T>,
): Promise<T> => {
  const afterCommit: (() => void)[] = [];
  const result = await database.transaction((tx) =>
    storage.run({ executor: tx as unknown as Executor, afterCommit }, () =>
      work(tx),
    ),
  );
  for (const callback of afterCommit) callback();
  return result;
};

export const afterCommit = (callback: () => void): void => {
  const context = storage.getStore();
  if (context) {
    context.afterCommit.push(callback);
    return;
  }
  callback();
};

// why: a rolled-back savepoint must not leave its after-commit work queued for the outer commit
const checkpointAfterCommit = (): (() => void) => {
  const context = storage.getStore();
  if (!context) return () => {};
  const checkpoint = context.afterCommit.length;
  return () => {
    context.afterCommit.length = checkpoint;
  };
};

let savepointCounter = 0;

export type SavepointResult =
  | { ok: true }
  | { ok: false; error: unknown };

// why: isolates work in a savepoint so its database error rolls back only its statements and leaves the outer transaction healthy
export const withSavepoint = async (
  database: Executor,
  work: () => Promise<void>,
): Promise<SavepointResult> => {
  if (database === db) {
    try {
      await work();
      return { ok: true };
    } catch (error) {
      return { ok: false, error };
    }
  }
  const savepoint = `platypus_sp_${++savepointCounter}`;
  await database.execute(sql.raw(`savepoint ${savepoint}`));
  const discardAfterCommit = checkpointAfterCommit();
  try {
    await work();
  } catch (error) {
    await database.execute(sql.raw(`rollback to savepoint ${savepoint}`));
    await database.execute(sql.raw(`release savepoint ${savepoint}`));
    discardAfterCommit();
    return { ok: false, error };
  }
  await database.execute(sql.raw(`release savepoint ${savepoint}`));
  return { ok: true };
};

export const currentExecutor = (): Executor =>
  storage.getStore()?.executor ?? db;
