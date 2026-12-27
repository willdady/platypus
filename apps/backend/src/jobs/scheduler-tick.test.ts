import { describe, it, expect, afterEach, vi } from "vitest";
import { mockLogger } from "../test-setup.ts";

const {
  mockSweepMissedEnds,
  mockSweepOutbox,
  mockInboundReminders,
  mockStartWaitingInboxTurns,
} = vi.hoisted(() => ({
  mockSweepMissedEnds: vi.fn(),
  mockSweepOutbox: vi.fn(),
  mockInboundReminders: vi.fn(),
  mockStartWaitingInboxTurns: vi.fn(),
}));

// why: every query fails, so processDueTriggers throws on its first read
vi.mock("../index.ts", () => ({
  db: new Proxy(
    {},
    {
      get: (_target, key) => {
        if (key === "$client") return {};
        throw new Error("database unavailable");
      },
    },
  ),
}));
vi.mock("../db/advisory-lock.ts", () => ({
  ADVISORY_LOCK_IDS: { scheduler: 987654321 },
  withAdvisoryLock: async (
    _pool: unknown,
    _lockId: number,
    fn: () => Promise<void>,
  ) => fn(),
}));
vi.mock("../services/a2a-task-lifecycle.ts", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../services/a2a-task-lifecycle.ts")
  >()),
  sweepMissedEnds: mockSweepMissedEnds,
}));
vi.mock("../services/outbox.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/outbox.ts")>()),
  sweepOutbox: mockSweepOutbox,
}));
vi.mock("../services/inbound-trigger.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/inbound-trigger.ts")>()),
  sendInboundTokenReminders: mockInboundReminders,
}));
vi.mock("../services/a2a-token.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/a2a-token.ts")>()),
  sendA2aTokenReminders: vi.fn(),
}));
vi.mock("../services/agent-session-inbox.ts", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../services/agent-session-inbox.ts")
  >()),
  startWaitingInboxTurns: mockStartWaitingInboxTurns,
}));

import { startScheduler } from "./scheduler.ts";

afterEach(() => {
  vi.useRealTimers();
});

describe("scheduler tick", () => {
  it("runs the later steps when processing due Triggers throws", async () => {
    mockSweepMissedEnds.mockResolvedValue(undefined);
    mockSweepOutbox.mockResolvedValue(undefined);
    mockInboundReminders.mockResolvedValue(undefined);
    mockStartWaitingInboxTurns.mockResolvedValue(undefined);
    vi.useFakeTimers();
    // why: ticks are wall-clock aligned; start just before a boundary
    vi.setSystemTime(new Date("2026-08-31T08:59:59.000Z"));

    const stop = startScheduler();
    await vi.advanceTimersByTimeAsync(2_000);
    stop();

    expect(mockSweepMissedEnds).toHaveBeenCalled();
    expect(mockSweepOutbox).toHaveBeenCalled();
    expect(mockInboundReminders).toHaveBeenCalled();
  });

  it("logs a rejected startWaitingInboxTurns and still runs the rest of the tick", async () => {
    const failure = new Error("inbox unavailable");
    mockSweepMissedEnds.mockResolvedValue(undefined);
    mockSweepOutbox.mockResolvedValue(undefined);
    mockInboundReminders.mockResolvedValue(undefined);
    mockStartWaitingInboxTurns.mockRejectedValue(failure);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-31T08:59:59.000Z"));

    const stop = startScheduler();
    await vi.advanceTimersByTimeAsync(2_000);
    stop();

    expect(mockStartWaitingInboxTurns).toHaveBeenCalledTimes(1);
    expect(mockLogger.error).toHaveBeenCalledWith(
      { error: failure },
      "Starting waiting Inbox Turns failed",
    );
    expect(mockSweepMissedEnds).toHaveBeenCalled();
    expect(mockSweepOutbox).toHaveBeenCalled();
    expect(mockInboundReminders).toHaveBeenCalled();
  });
});
