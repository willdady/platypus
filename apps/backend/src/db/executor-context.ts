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

export const withExecutor = <T>(executor: Executor, fn: () => T): T => {
  const context: Context = { executor, afterCommit: [] };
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
        flush();
        throw error;
      },
    ) as T;
  }
  flush();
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
