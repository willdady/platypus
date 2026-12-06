import type { FakeDb } from "../../fake-db.ts";
import type { PlatypusUIMessage } from "../../types.ts";
import { startRun } from "../run-lifecycle.ts";
import type { RunRegistry } from "../run-registry.ts";
import type { RunSink } from "../types.ts";

type Transaction = (cb: (tx: unknown) => Promise<unknown>) => Promise<unknown>;

export const gateTransactions = (fake: FakeDb) => {
  const gate = Promise.withResolvers<void>();
  const handle = fake.handle as { transaction: Transaction };
  const transaction = handle.transaction.bind(handle);
  handle.transaction = (cb) => gate.promise.then(() => transaction(cb));
  return gate;
};

export const beginRun = (
  sink: RunSink,
  registry: RunRegistry,
  runId: string,
  messages: PlatypusUIMessage[],
) => {
  const run = startRun({
    runId,
    registry,
    onTerminate: ({ status, error, stats }) =>
      sink.onFinish({ runId, status, messages, stats, error }),
  });
  const started = run.trackStart(sink.onStart({ runId, messages }));
  return { run, started };
};

export const observeSink = (sink: RunSink) => {
  const order: string[] = [];
  const finished = Promise.withResolvers<void>();
  const start = sink.onStart.bind(sink);
  sink.onStart = async (ctx) => {
    order.push("onStart:begin");
    await start(ctx);
    order.push("onStart:committed");
  };
  const finish = sink.onFinish.bind(sink);
  sink.onFinish = async (ctx) => {
    order.push("onFinish");
    try {
      await finish(ctx);
    } finally {
      finished.resolve();
    }
  };
  return { order, finished: finished.promise };
};
