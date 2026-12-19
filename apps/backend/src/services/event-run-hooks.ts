import { AsyncLocalStorage } from "node:async_hooks";
import type { Tx } from "../index.ts";

export type EventRunHooks = {
  // why: called inside the transaction that records the run, so the run and the Trigger's outbox row settle atomically
  onRunRecorded?: (tx: Tx) => Promise<void>;
  onRunCommitted?: () => void;
};

const storage = new AsyncLocalStorage<EventRunHooks>();

export const withEventRunHooks = <T>(hooks: EventRunHooks, fn: () => T): T =>
  storage.run(hooks, fn);

export const currentEventRunHooks = (): EventRunHooks | undefined =>
  storage.getStore();
