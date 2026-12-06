import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { resetMockDb, seedDb, type Row } from "../test-utils.ts";

vi.mock("../storage/utils.ts", () => ({
  extractFiles: vi.fn((messages: unknown[]) => Promise.resolve(messages)),
}));

import type { PlatypusUIMessage } from "../types.ts";
import { ABORT_GRACE_MS, startRun } from "./run-lifecycle.ts";
import { RunRegistry } from "./run-registry.ts";
import { ChatSink, type ChatSinkParams } from "./sinks/chat-sink.ts";
import { TriggerSink } from "./sinks/trigger-sink.ts";
import type { RunSink } from "./types.ts";

const t0 = new Date("2026-08-30T12:00:00.000Z");

const u0: PlatypusUIMessage = {
  id: "u0",
  role: "user",
  parts: [{ type: "text", text: "u0" }],
};
const a0: PlatypusUIMessage = {
  id: "a0",
  role: "assistant",
  parts: [{ type: "text", text: "a0" }],
};
const u1: PlatypusUIMessage = {
  id: "u1",
  role: "user",
  parts: [{ type: "text", text: "u1" }],
};
const u2: PlatypusUIMessage = {
  id: "u2",
  role: "user",
  parts: [{ type: "text", text: "u2" }],
};

const rowOf = (fake: ReturnType<typeof seedDb>, table: string, id: string) =>
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a table no test seeded or wrote is absent
  fake.tables[table]?.find((row) => row.id === id);

type Transaction = (cb: (tx: unknown) => Promise<unknown>) => Promise<unknown>;

// why: holds the sink's claim open, so the run can be aborted while its onStart is in flight
const gateTransactions = (fake: ReturnType<typeof seedDb>) => {
  const gate = Promise.withResolvers<void>();
  const handle = fake.handle as { transaction: Transaction };
  const transaction = handle.transaction.bind(handle);
  handle.transaction = (cb) => gate.promise.then(() => transaction(cb));
  return gate;
};

const beginRun = (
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

// why: records the order, and lets a test know the whole onFinish has settled
const observeSink = (sink: RunSink) => {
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

const chatRow = (overrides: Row = {}): Row => ({
  id: "chat-1",
  workspaceId: "ws-1",
  title: "Untitled",
  status: "succeeded",
  activeLeafId: "a0",
  runHeartbeatAt: t0,
  ...overrides,
});

const messageRow = (
  id: string,
  parentId: string | null,
  role: "user" | "assistant",
): Row => ({
  chatId: "chat-1",
  id,
  parentId,
  role,
  parts: [{ type: "text", text: id }],
  metadata: null,
  deletedAt: null,
});

const seedChat = () =>
  seedDb(
    {
      workspace: [{ id: "ws-1", ownerId: "owner-1" }],
      chat: [chatRow()],
      chat_message: [
        messageRow("u0", null, "user"),
        messageRow("a0", "u0", "assistant"),
      ],
    },
    { unique: { chat: [{ name: "chat_pkey", columns: ["id"] }] } },
  );

const submitSink = (overrides: Partial<ChatSinkParams>) =>
  new ChatSink({
    orgId: "org-1",
    workspaceId: "ws-1",
    ownerId: "owner-1",
    message: u1,
    parentId: "a0",
    ...overrides,
  });

let registry: RunRegistry;

beforeEach(() => {
  resetMockDb();
  registry = new RunRegistry();
  vi.useFakeTimers();
  vi.setSystemTime(t0);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a run stopped while ChatSink.onStart is still committing", () => {
  it("finishes the Chat once the claim lands, and the next turn is accepted", async () => {
    const fake = seedChat();
    const gate = gateTransactions(fake);
    const sink = submitSink({});
    const { order, finished } = observeSink(sink);
    const { started } = beginRun(sink, registry, "chat-1", [u0, a0, u1]);

    expect(registry.cancel("chat-1")).toBe(true);
    await vi.advanceTimersByTimeAsync(ABORT_GRACE_MS);

    expect(order).toEqual(["onStart:begin"]);

    gate.resolve();
    await started;
    await finished;
    await Promise.resolve();

    expect(order).toEqual([
      "onStart:begin",
      "onStart:committed",
      "onFinish",
    ]);
    expect(rowOf(fake, "chat", "chat-1")?.status).toBe("cancelled");
    expect(vi.getTimerCount()).toBe(0);
    expect(registry.has("chat-1")).toBe(false);

    const next = submitSink({ message: u2, parentId: "u1" });
    await expect(
      next.onStart({ runId: "chat-1", messages: [u0, a0, u1, u2] }),
    ).resolves.toBeUndefined();
    await next.onFinish({
      runId: "chat-1",
      status: "cancelled",
      messages: [u0, a0, u1, u2],
      stats: {},
    });
  });
});

describe("a run stopped while TriggerSink.onStart is still committing", () => {
  it("ends the trigger_run once its row lands, not before", async () => {
    const fake = seedDb({ workspace: [{ id: "ws-1", ownerId: "owner-1" }] });
    const gate = gateTransactions(fake);
    const sink = new TriggerSink({
      triggerId: "trigger-1",
      workspaceId: "ws-1",
      ownerId: "owner-1",
    });
    const { order, finished } = observeSink(sink);
    const { started } = beginRun(sink, registry, "run-1", []);

    expect(registry.cancel("run-1")).toBe(true);
    await vi.advanceTimersByTimeAsync(ABORT_GRACE_MS);

    expect(order).toEqual(["onStart:begin"]);

    gate.resolve();
    await started;
    await finished;
    await Promise.resolve();

    expect(order).toEqual([
      "onStart:begin",
      "onStart:committed",
      "onFinish",
    ]);
    expect(rowOf(fake, "trigger_run", "run-1")?.status).toBe("cancelled");
    expect(registry.has("run-1")).toBe(false);
  });
});
