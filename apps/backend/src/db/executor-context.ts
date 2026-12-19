import { AsyncLocalStorage } from "node:async_hooks";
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

export const currentExecutor = (): Executor =>
  storage.getStore()?.executor ?? db;
