import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { nanoid } from "nanoid";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  asDb,
  renderSql,
  renderedWheres,
  resetMockDb,
  mockDb,
  seedDb,
  type Row,
} from "../test-utils.ts";
import { db, type Tx } from "../index.ts";
import { transactionWithFollowUp } from "../db/transaction.ts";
import { mockLogger } from "../test-setup.ts";
import type { EventTriggerEventPayload } from "@platypus/schemas";

vi.mock("nanoid", { spy: true });

const { mockAnnounce, mockDeletePrefix, delegatedAgentSessionIds } = vi.hoisted(
  () => ({
    mockAnnounce: vi.fn(),
    mockDeletePrefix: vi.fn<(prefix: string) => Promise<void>>(),
    delegatedAgentSessionIds: vi.fn<
      (database: unknown, ids: readonly string[]) => Promise<string[]>
    >(() => Promise.resolve([])),
  }),
);

vi.mock("./trigger-run-announce.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./trigger-run-announce.ts")>()),
  announceTriggerRunsEnded: mockAnnounce,
}));

vi.mock("./delegated-agent-sessions.ts", () => ({
  delegatedAgentSessionIds,
}));

vi.mock("../storage/index.ts", () => ({
  getStorage: () => ({ deletePrefix: mockDeletePrefix }),
}));

import {
  acceptInboundTriggerRun,
  adoptPendingTriggerRun,
  cancelPendingTriggerRuns,
  endTriggerRun,
  failAbandonedTriggerRuns,
  failUnstartedTriggerRun,
  LIVE_TRIGGER_RUN_STATUSES,
  liveTriggerRun,
  notLiveTriggerRun,
  openTriggerRun,
  recordSuppressedTriggerRun,
  retainTriggerRuns,
  suppressTriggerRun,
  triggerRunsEnded,
  type EndTriggerRunInput,
} from "./trigger-run-lifecycle.ts";

const NOW = new Date("2026-01-01T12:00:00Z");
const cardData = { id: "card-1" } as EventTriggerEventPayload["data"];

const runRow = (fake: { tables: Record<string, Row[]> }, id = "run-1") =>
  fake.tables.trigger_run.find((run) => run.id === id);

const seededWorld = (
  rows: { runs?: Row[]; events?: Row[]; agentSessions?: Row[] } = {},
) =>
  seedDb({
    trigger: [
      {
        id: "trigger-1",
        workspaceId: "ws-1",
        maxRunsToKeep: 10,
      },
    ],
    workspace: [{ id: "ws-1", organizationId: "org-1" }],
    trigger_run: rows.runs ?? [],
    trigger_run_event: rows.events ?? [],
    agent_session: rows.agentSessions ?? [],
  });

const end = (over: Partial<EndTriggerRunInput> = {}) =>
  endTriggerRun({
    runId: "run-1",
    status: "succeeded",
    stats: {},
    eventsTruncated: false,
    failedToolCalls: 0,
    claimToken: "claim-1",
    ...over,
  });

describe("the live-status predicate", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  it("is `pending` or `running`, and nothing else", () => {
    expect(LIVE_TRIGGER_RUN_STATUSES).toEqual(["pending", "running"]);
  });

  it("spells a live run as the same two statuses for a reader", () => {
    expect(renderSql(liveTriggerRun())).toEqual({
      sql: `"trigger_run"."status" in ($1, $2)`,
      params: ["pending", "running"],
    });
    expect(renderSql(notLiveTriggerRun())).toEqual({
      sql: `"trigger_run"."status" not in ($1, $2)`,
      params: ["pending", "running"],
    });
  });
});

describe("openTriggerRun", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  it("inserts a triggerRun row with status running and event metadata", async () => {
    await openTriggerRun(asDb<Tx>(mockDb), {
      runId: "run-1",
      triggerId: "trigger-1",
      claimToken: "claim-1",
      eventType: "card.created",
      eventData: cardData,
    });

    expect(mockDb.insert).toHaveBeenCalledTimes(1);
    const inserted = mockDb.values.mock.calls[0][0] as Record<string, unknown>;
    expect(inserted.id).toBe("run-1");
    expect(inserted.triggerId).toBe("trigger-1");
    expect(inserted.status).toBe("running");
    expect(inserted.runClaim).toBe("claim-1");
    expect(inserted.entityId).toBeNull();
    expect(inserted.eventType).toBe("card.created");
    expect(inserted.eventData).toEqual({ id: "card-1" });
    expect(inserted.startedAt).toBeInstanceOf(Date);
    expect(inserted.createdAt).toBeInstanceOf(Date);
  });

  it("stores the event's entity so the run-rate breaker can count per record", async () => {
    await openTriggerRun(asDb<Tx>(mockDb), {
      runId: "run-1",
      triggerId: "trigger-1",
      claimToken: "claim-1",
      entityId: "card-1",
      eventType: "card.updated",
      eventData: cardData,
    });

    const inserted = mockDb.values.mock.calls[0][0] as Record<string, unknown>;
    expect(inserted.entityId).toBe("card-1");
  });

  it("inserts a row with null event metadata when no event context is provided", async () => {
    await openTriggerRun(asDb<Tx>(mockDb), {
      runId: "run-1",
      triggerId: "trigger-1",
      claimToken: "claim-1",
    });

    const inserted = mockDb.values.mock.calls[0][0] as Record<string, unknown>;
    expect(inserted.eventType).toBeNull();
    expect(inserted.eventData).toBeNull();
  });
});

describe("adoptPendingTriggerRun", () => {
  beforeEach(() => {
    resetMockDb();
  });

  it("moves the pending row to running and stamps the real start", async () => {
    const fake = seedDb({
      trigger_run: [
        {
          id: "run-1",
          triggerId: "trigger-1",
          status: "pending",
          startedAt: new Date(NOW.getTime() - 60_000),
        },
      ],
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);

    await db.transaction((tx: Tx) =>
      adoptPendingTriggerRun(tx, "run-1", "claim-1"),
    );

    expect(runRow(fake)).toMatchObject({
      status: "running",
      startedAt: NOW,
      runClaim: "claim-1",
    });
  });

  it("fails and leaves the row as it was when the run is no longer pending", async () => {
    const swept = {
      id: "run-1",
      triggerId: "trigger-1",
      status: "failed",
      errorMessage: "Server restarted during execution",
      completedAt: new Date(NOW.getTime() - 30_000),
      startedAt: new Date(NOW.getTime() - 60_000),
    };
    const fake = seedDb({ trigger_run: [swept] });

    await expect(
      db.transaction((tx: Tx) =>
        adoptPendingTriggerRun(tx, "run-1", "claim-1"),
      ),
    ).rejects.toThrow("Trigger run 'run-1' is no longer pending; not started");

    expect(runRow(fake)).toEqual(swept);
  });
});

describe("acceptInboundTriggerRun", () => {
  beforeEach(() => {
    resetMockDb();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("writes a pending row carrying the record and the call's inputs", async () => {
    const fake = seedDb({ trigger_run: [] });

    await db.transaction((tx: Tx) =>
      acceptInboundTriggerRun(tx, {
        runId: "run-1",
        triggerId: "trigger-1",
        entityId: "PLAT-42",
        inputs: { issueKey: "PLAT-42" },
      }),
    );

    expect(runRow(fake)).toMatchObject({
      id: "run-1",
      triggerId: "trigger-1",
      status: "pending",
      entityId: "PLAT-42",
      eventType: null,
      eventData: { inputs: { issueKey: "PLAT-42" } },
      startedAt: NOW,
    });
    expect(mockAnnounce).not.toHaveBeenCalled();
  });
});

describe("endTriggerRun", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
    mockDb.returning.mockResolvedValue([]);
  });

  it("maps a succeeded run to status 'success' with stats", async () => {
    await end({
      stats: {
        steps: 2,
        toolCalls: [{ name: "tool1", count: 3 }],
        inputTokens: 100,
        outputTokens: 50,
      },
    });

    expect(mockDb.update).toHaveBeenCalledTimes(1);
    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.status).toBe("success");
    expect(setArg.errorMessage).toBeNull();
    expect(setArg.stats).toEqual({
      steps: 2,
      toolCalls: [{ name: "tool1", count: 3 }],
      inputTokens: 100,
      outputTokens: 50,
    });
    expect(setArg.completedAt).toBeInstanceOf(Date);
  });

  it("persists Context occupancy alongside the unchanged token sums", async () => {
    await end({
      stats: {
        steps: 4,
        toolCalls: [{ name: "tool1", count: 3 }],
        inputTokens: 100,
        outputTokens: 50,
        contextOccupancy: 42,
      },
    });

    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.stats).toEqual({
      steps: 4,
      toolCalls: [{ name: "tool1", count: 3 }],
      inputTokens: 100,
      outputTokens: 50,
      contextOccupancy: 42,
    });
  });

  it("omits occupancy for a Provider that reported no usage", async () => {
    await end({
      stats: { steps: 1, toolCalls: [], inputTokens: 0, outputTokens: 0 },
    });

    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.stats).not.toHaveProperty("contextOccupancy");
  });

  it("persists the cached-input breakdown alongside the unchanged token sums", async () => {
    await end({
      stats: {
        steps: 4,
        toolCalls: [{ name: "tool1", count: 3 }],
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 900,
        cacheWriteTokens: 0,
      },
    });

    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.stats).toEqual({
      steps: 4,
      toolCalls: [{ name: "tool1", count: 3 }],
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 900,
      cacheWriteTokens: 0,
    });
  });

  it("persists the per-model breakdown of the token sums", async () => {
    const usageByModel = [
      { providerId: "p1", model: "big", inputTokens: 70, outputTokens: 40 },
      { providerId: "p2", model: "small", inputTokens: 30, outputTokens: 10 },
    ];

    await end({
      stats: {
        steps: 2,
        toolCalls: [],
        inputTokens: 100,
        outputTokens: 50,
        usageByModel,
      },
    });

    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.stats).toMatchObject({
      inputTokens: 100,
      outputTokens: 50,
      usageByModel,
    });
  });

  it("omits the cache fields for a run whose Provider reported none", async () => {
    await end({
      stats: { steps: 1, toolCalls: [], inputTokens: 10, outputTokens: 5 },
    });

    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.stats).not.toHaveProperty("cacheReadTokens");
    expect(setArg.stats).not.toHaveProperty("cacheWriteTokens");
  });

  it("persists the Fallback switch marker on the run's stats", async () => {
    const fallback = {
      from: { providerId: "p1", model: "m1" },
      to: { providerId: "p2", model: "m2" },
    };

    await end({
      stats: {
        steps: 1,
        toolCalls: [],
        inputTokens: 10,
        outputTokens: 5,
        fallback,
      },
    });

    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.stats).toMatchObject({ fallback });
  });

  it("maps a failed run to status 'failed' with the error message", async () => {
    await end({ status: "failed", error: new Error("Model exploded") });

    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.status).toBe("failed");
    expect(setArg.errorMessage).toBe("Model exploded");
    expect(setArg.stats).toBeNull();
    expect(setArg.completedAt).toBeInstanceOf(Date);
  });

  it("records a cancelled run as 'cancelled', not 'failed'", async () => {
    await end({ status: "cancelled" });

    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.status).toBe("cancelled");
    expect(setArg.errorMessage).toBeNull();
  });

  it("persists the final assistant text on the run", async () => {
    await end({ finalText: "Three cards moved to Done." });

    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.finalText).toBe("Three cards moved to Done.");
    expect(setArg.eventsTruncated).toBe(false);
  });

  it("stores no final text for a run that never produced one", async () => {
    await end({ status: "failed", error: new Error("Model exploded") });

    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.finalText).toBeNull();
  });

  it("stores no stats for a run that never observed a step", async () => {
    await end();

    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.stats).toBeNull();
  });

  it("persists the truncation marker on a run that hit the output limit", async () => {
    await end({
      stats: {
        steps: 1,
        toolCalls: [],
        inputTokens: 100,
        outputTokens: 4096,
        truncatedByTokenLimit: true,
      },
    });

    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.status).toBe("success");
    expect(setArg.stats).toEqual({
      steps: 1,
      toolCalls: [],
      inputTokens: 100,
      outputTokens: 4096,
      truncatedByTokenLimit: true,
    });
  });

  it("omits the marker entirely for a run that finished cleanly", async () => {
    await end({
      stats: { steps: 1, toolCalls: [], inputTokens: 1, outputTokens: 1 },
    });

    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.stats).not.toHaveProperty("truncatedByTokenLimit");
  });

  it("persists the step-limit marker on a run whose loop was stopped short", async () => {
    await end({
      stats: {
        steps: 15,
        toolCalls: [],
        inputTokens: 100,
        outputTokens: 200,
        stoppedAtStepLimit: true,
      },
    });

    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.status).toBe("success");
    expect(setArg.stats).toEqual({
      steps: 15,
      toolCalls: [],
      inputTokens: 100,
      outputTokens: 200,
      stoppedAtStepLimit: true,
    });
  });

  it("omits the step-limit marker for a run that finished cleanly", async () => {
    await end({
      stats: { steps: 1, toolCalls: [], inputTokens: 1, outputTokens: 1 },
    });

    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.stats).not.toHaveProperty("stoppedAtStepLimit");
  });

  it("carries the Run timeline's truncation and failed-tool-call markers (#1184)", async () => {
    await end({ eventsTruncated: true, failedToolCalls: 2 });

    const setArg = mockDb.set.mock.calls[0][0] as Record<string, unknown>;
    expect(setArg.eventsTruncated).toBe(true);
    expect(setArg.failedToolCalls).toBe(2);
  });
});

describe("a run's end", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
    mockDeletePrefix.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("announces the run it ended, once", async () => {
    const startedAt = new Date("2026-01-01T00:00:00Z");
    seedDb({
      trigger_run: [
        {
          id: "run-1",
          triggerId: "trigger-1",
          status: "running",
          runClaim: "claim-1",
          startedAt,
          completedAt: null,
          errorMessage: null,
        },
      ],
    });

    await end({ status: "failed", error: new Error("Run timed out") });

    expect(mockAnnounce).toHaveBeenCalledTimes(1);
    expect(mockAnnounce).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({
        runId: "run-1",
        triggerId: "trigger-1",
        status: "failed",
        errorMessage: "Run timed out",
        startedAt,
      }),
    ]);
  });

  it("changes nothing and announces nothing when the run has already ended", async () => {
    const ended = {
      id: "run-1",
      triggerId: "trigger-1",
      status: "success",
      startedAt: new Date("2026-01-01T00:00:00Z"),
      completedAt: new Date("2026-01-01T00:01:00Z"),
      errorMessage: null,
      finalText: "Done",
    };
    const fake = seedDb({ trigger_run: [ended] });

    await end({ status: "failed", error: new Error("late finish") });

    expect(runRow(fake)).toEqual(ended);
    expect(mockAnnounce).not.toHaveBeenCalled();
  });

  it("leaves a run the recovery sweep already failed untouched, and announces nothing", async () => {
    const swept = {
      id: "run-1",
      triggerId: "trigger-1",
      status: "failed",
      startedAt: new Date("2026-01-01T00:00:00Z"),
      completedAt: new Date("2026-01-01T00:30:00Z"),
      errorMessage: "Server restarted during execution",
    };
    const fake = seedDb({ trigger_run: [swept] });

    await end({ status: "failed", error: new Error("Run timed out") });

    expect(runRow(fake)).toEqual(swept);
    expect(mockAnnounce).not.toHaveBeenCalled();
  });

  it("announces nothing for a run whose row is gone (its Trigger was deleted)", async () => {
    seedDb({ trigger_run: [] });

    await end();

    expect(mockAnnounce).not.toHaveBeenCalled();
  });

  it("prunes the ended run's Trigger history once the write has landed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
    vi.stubEnv("TRIGGER_BREAKER_WINDOW_SECONDS", "3600");
    const longAgo = new Date("2026-01-01T09:00:00Z");
    const fake = seedDb({
      trigger: [{ id: "trigger-1", workspaceId: "ws-1", maxRunsToKeep: 1 }],
      workspace: [{ id: "ws-1", organizationId: "org-1" }],
      trigger_run: [
        {
          id: "run-1",
          triggerId: "trigger-1",
          status: "running",
          runClaim: "claim-1",
          startedAt: new Date("2026-01-01T11:59:00Z"),
        },
        {
          id: "run-old",
          triggerId: "trigger-1",
          status: "success",
          startedAt: longAgo,
          completedAt: longAgo,
        },
      ],
    });

    await end();

    expect(fake.tables.trigger_run.map((run) => run.id)).toEqual(["run-1"]);
  });
});

describe("failUnstartedTriggerRun", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  it("fails a pending run with the firing's error and announces it", async () => {
    const fake = seedDb({
      trigger_run: [
        {
          id: "run-1",
          triggerId: "trigger-1",
          status: "pending",
          startedAt: NOW,
        },
      ],
    });

    await failUnstartedTriggerRun("run-1", new Error("Workspace not found"));

    expect(runRow(fake)).toMatchObject({
      status: "failed",
      errorMessage: "Workspace not found",
    });
    expect(runRow(fake)?.completedAt).toBeInstanceOf(Date);
    expect(mockAnnounce).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({ runId: "run-1", status: "failed" }),
    ]);
  });

  it("leaves a run its Drive already adopted alone", async () => {
    const running = {
      id: "run-1",
      triggerId: "trigger-1",
      status: "running",
      startedAt: NOW,
      errorMessage: null,
    };
    const fake = seedDb({ trigger_run: [running] });

    await failUnstartedTriggerRun("run-1", new Error("late"));

    expect(runRow(fake)).toEqual(running);
    expect(mockAnnounce).not.toHaveBeenCalled();
  });

  it("logs a write it cannot make instead of rejecting", async () => {
    mockDb.returning.mockRejectedValueOnce(new Error("db down"));

    await expect(
      failUnstartedTriggerRun("run-1", new Error("boom")),
    ).resolves.toBeUndefined();

    expect(mockLogger.error).toHaveBeenCalledWith(
      { runId: "run-1", error: "db down" },
      "Failed to mark a pending trigger run as failed",
    );
  });
});

describe("failAbandonedTriggerRuns", () => {
  const cutoff = new Date("2026-01-01T11:00:00Z");
  const old = new Date("2026-01-01T10:00:00Z");
  const recent = new Date("2026-01-01T11:59:00Z");

  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  it("fails the runs past their cutoff and closes their open events", async () => {
    const fake = seededWorld({
      runs: [
        {
          id: "run-running",
          triggerId: "trigger-1",
          status: "running",
          startedAt: old,
        },
        {
          id: "run-recent",
          triggerId: "trigger-1",
          status: "running",
          startedAt: recent,
        },
        {
          id: "run-done",
          triggerId: "trigger-1",
          status: "success",
          startedAt: old,
        },
      ],
      events: [
        { id: "ev-1", runId: "run-running", seq: 0, status: "running" },
        { id: "ev-2", runId: "run-done", seq: 0, status: "running" },
      ],
    });

    await failAbandonedTriggerRuns({
      runningCutoff: cutoff,
      pendingCutoff: cutoff,
      agentSessionStaleCutoff: cutoff,
    });

    expect(runRow(fake, "run-running")).toMatchObject({
      status: "failed",
      errorMessage: "Server restarted during execution",
    });
    expect(runRow(fake, "run-recent")?.status).toBe("running");
    expect(runRow(fake, "run-done")?.status).toBe("success");
    expect(fake.tables.trigger_run_event).toEqual([
      expect.objectContaining({ id: "ev-1", status: "error" }),
      expect.objectContaining({ id: "ev-2", status: "running" }),
    ]);
    expect(mockAnnounce).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({ runId: "run-running", status: "failed" }),
    ]);
  });

  it("gives a pending run its own, shorter cutoff", async () => {
    const fake = seededWorld({
      runs: [
        {
          id: "run-pending",
          triggerId: "trigger-1",
          status: "pending",
          startedAt: old,
        },
      ],
    });

    await failAbandonedTriggerRuns({
      runningCutoff: new Date("2026-01-01T09:00:00Z"),
      pendingCutoff: new Date("2026-01-01T10:30:00Z"),
      agentSessionStaleCutoff: cutoff,
    });

    expect(runRow(fake, "run-pending")?.status).toBe("failed");
  });

  it("is not revived or re-announced by a late finish", async () => {
    const fake = seededWorld({
      runs: [
        {
          id: "run-1",
          triggerId: "trigger-1",
          status: "running",
          startedAt: old,
          errorMessage: null,
        },
      ],
      events: [{ id: "ev-1", runId: "run-1", seq: 0, status: "running" }],
    });

    await failAbandonedTriggerRuns({
      runningCutoff: cutoff,
      pendingCutoff: cutoff,
      agentSessionStaleCutoff: cutoff,
    });
    await end({ status: "succeeded" });

    expect(runRow(fake, "run-1")).toMatchObject({
      status: "failed",
      errorMessage: "Server restarted during execution",
    });
    expect(fake.tables.trigger_run_event[0]).toMatchObject({ status: "error" });
    expect(mockAnnounce).toHaveBeenCalledTimes(1);
    expect(mockAnnounce).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({ runId: "run-1", status: "failed" }),
    ]);
  });

  it("touches nothing when no run was abandoned", async () => {
    const fake = seededWorld({
      runs: [
        {
          id: "run-1",
          triggerId: "trigger-1",
          status: "running",
          startedAt: recent,
        },
      ],
    });

    await failAbandonedTriggerRuns({
      runningCutoff: cutoff,
      pendingCutoff: cutoff,
      agentSessionStaleCutoff: cutoff,
    });

    expect(fake.queries.filter((q) => q.kind === "update")).toHaveLength(1);
    expect(mockAnnounce).not.toHaveBeenCalled();
  });

  it("protects a recent run when its Session just failed in the sink finish window", async () => {
    // why: the sink writes Session failed before the run ends, so a fresh terminal Session must not be reclaimed.
    const fake = seededWorld({
      runs: [
        {
          id: "run-chat-failed-fresh",
          triggerId: "trigger-1",
          status: "running",
          startedAt: recent,
        },
      ],
      agentSessions: [
        {
          id: "chat-1",
          triggerRunId: "run-chat-failed-fresh",
          status: "failed",
          runHeartbeatAt: recent,
        },
      ],
      events: [
        {
          id: "ev-chat-1",
          runId: "run-chat-failed-fresh",
          seq: 0,
          status: "running",
        },
      ],
    });

    await failAbandonedTriggerRuns({
      runningCutoff: cutoff,
      pendingCutoff: cutoff,
      agentSessionStaleCutoff: cutoff,
    });

    expect(runRow(fake, "run-chat-failed-fresh")?.status).toBe("running");
    expect(fake.tables.trigger_run_event[0]).toMatchObject({
      status: "running",
    });
    expect(mockAnnounce).not.toHaveBeenCalled();
  });

  it("reclaims a recent run whose failed Session heartbeat is stale and closes its events", async () => {
    const fake = seededWorld({
      runs: [
        {
          id: "run-chat-failed-stale",
          triggerId: "trigger-1",
          status: "running",
          startedAt: recent,
        },
      ],
      agentSessions: [
        {
          id: "chat-1",
          triggerRunId: "run-chat-failed-stale",
          status: "failed",
          runHeartbeatAt: old,
        },
      ],
      events: [
        {
          id: "ev-chat-1",
          runId: "run-chat-failed-stale",
          seq: 0,
          status: "running",
        },
      ],
    });

    await failAbandonedTriggerRuns({
      runningCutoff: cutoff,
      pendingCutoff: cutoff,
      agentSessionStaleCutoff: cutoff,
    });

    expect(runRow(fake, "run-chat-failed-stale")).toMatchObject({
      status: "failed",
      errorMessage: "Server restarted during execution",
    });
    expect(fake.tables.trigger_run_event).toEqual([
      expect.objectContaining({ id: "ev-chat-1", status: "error" }),
    ]);
    expect(mockAnnounce).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({
        runId: "run-chat-failed-stale",
        status: "failed",
      }),
    ]);
  });

  it("fails a recent running run whose Session heartbeat went stale and closes its events", async () => {
    const fake = seededWorld({
      runs: [
        {
          id: "run-chat-stale",
          triggerId: "trigger-1",
          status: "running",
          startedAt: recent,
        },
      ],
      agentSessions: [
        {
          id: "chat-1",
          triggerRunId: "run-chat-stale",
          status: "running",
          runHeartbeatAt: old,
        },
      ],
      events: [
        { id: "ev-stale", runId: "run-chat-stale", seq: 0, status: "running" },
      ],
    });

    await failAbandonedTriggerRuns({
      runningCutoff: cutoff,
      pendingCutoff: cutoff,
      agentSessionStaleCutoff: cutoff,
    });

    expect(runRow(fake, "run-chat-stale")).toMatchObject({ status: "failed" });
    expect(fake.tables.trigger_run_event[0]).toMatchObject({
      id: "ev-stale",
      status: "error",
    });
    expect(mockAnnounce).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({ runId: "run-chat-stale", status: "failed" }),
    ]);
  });

  it("leaves a recent running run alone when its Session is live", async () => {
    const fake = seededWorld({
      runs: [
        {
          id: "run-chat-live",
          triggerId: "trigger-1",
          status: "running",
          startedAt: recent,
        },
      ],
      agentSessions: [
        {
          id: "chat-1",
          triggerRunId: "run-chat-live",
          status: "running",
          runHeartbeatAt: recent,
        },
      ],
    });

    await failAbandonedTriggerRuns({
      runningCutoff: cutoff,
      pendingCutoff: cutoff,
      agentSessionStaleCutoff: cutoff,
    });

    expect(runRow(fake, "run-chat-live")?.status).toBe("running");
    expect(mockAnnounce).not.toHaveBeenCalled();
  });

  it("leaves a recent run alone when its Session already succeeded during the finish window", async () => {
    const fake = seededWorld({
      runs: [
        {
          id: "run-finishing",
          triggerId: "trigger-1",
          status: "running",
          startedAt: recent,
        },
      ],
      agentSessions: [
        {
          id: "chat-1",
          triggerRunId: "run-finishing",
          status: "succeeded",
          runHeartbeatAt: recent,
        },
      ],
      events: [
        {
          id: "ev-finishing",
          runId: "run-finishing",
          seq: 0,
          status: "running",
        },
      ],
    });

    await failAbandonedTriggerRuns({
      runningCutoff: cutoff,
      pendingCutoff: cutoff,
      agentSessionStaleCutoff: cutoff,
    });

    expect(runRow(fake, "run-finishing")?.status).toBe("running");
    expect(fake.tables.trigger_run_event[0]).toMatchObject({
      status: "running",
    });
    expect(mockAnnounce).not.toHaveBeenCalled();
  });

  it("reclaims a running run whose succeeded Session went stale after a crash between sinks", async () => {
    const fake = seededWorld({
      runs: [
        {
          id: "run-succeeded-stale",
          triggerId: "trigger-1",
          status: "running",
          startedAt: recent,
        },
      ],
      agentSessions: [
        {
          id: "chat-1",
          triggerRunId: "run-succeeded-stale",
          status: "succeeded",
          runHeartbeatAt: old,
        },
      ],
      events: [
        {
          id: "ev-succ-stale",
          runId: "run-succeeded-stale",
          seq: 0,
          status: "running",
        },
      ],
    });

    await failAbandonedTriggerRuns({
      runningCutoff: cutoff,
      pendingCutoff: cutoff,
      agentSessionStaleCutoff: cutoff,
    });

    expect(runRow(fake, "run-succeeded-stale")).toMatchObject({
      status: "failed",
      errorMessage: "Server restarted during execution",
    });
    expect(fake.tables.trigger_run_event[0]).toMatchObject({
      id: "ev-succ-stale",
      status: "error",
    });
    expect(mockAnnounce).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({
        runId: "run-succeeded-stale",
        status: "failed",
      }),
    ]);
  });

  it("leaves a recent run alone when its Session was cancelled", async () => {
    const fake = seededWorld({
      runs: [
        {
          id: "run-cancelled-chat",
          triggerId: "trigger-1",
          status: "running",
          startedAt: recent,
        },
      ],
      agentSessions: [
        {
          id: "chat-1",
          triggerRunId: "run-cancelled-chat",
          status: "cancelled",
          runHeartbeatAt: recent,
        },
      ],
    });

    await failAbandonedTriggerRuns({
      runningCutoff: cutoff,
      pendingCutoff: cutoff,
      agentSessionStaleCutoff: cutoff,
    });

    expect(runRow(fake, "run-cancelled-chat")?.status).toBe("running");
    expect(mockAnnounce).not.toHaveBeenCalled();
  });

  it("reclaims a running run whose cancelled Session went stale", async () => {
    const fake = seededWorld({
      runs: [
        {
          id: "run-cancelled-stale",
          triggerId: "trigger-1",
          status: "running",
          startedAt: recent,
        },
      ],
      agentSessions: [
        {
          id: "chat-1",
          triggerRunId: "run-cancelled-stale",
          status: "cancelled",
          runHeartbeatAt: old,
        },
      ],
    });

    await failAbandonedTriggerRuns({
      runningCutoff: cutoff,
      pendingCutoff: cutoff,
      agentSessionStaleCutoff: cutoff,
    });

    expect(runRow(fake, "run-cancelled-stale")?.status).toBe("failed");
    expect(mockAnnounce).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({
        runId: "run-cancelled-stale",
        status: "failed",
      }),
    ]);
  });

  it("leaves a recent run alone when it has no linked Session", async () => {
    const fake = seededWorld({
      runs: [
        {
          id: "run-no-chat",
          triggerId: "trigger-1",
          status: "running",
          startedAt: recent,
        },
      ],
    });

    await failAbandonedTriggerRuns({
      runningCutoff: cutoff,
      pendingCutoff: cutoff,
      agentSessionStaleCutoff: cutoff,
    });

    expect(runRow(fake, "run-no-chat")?.status).toBe("running");
    expect(mockAnnounce).not.toHaveBeenCalled();
  });
});

describe("suppression", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
    vi.mocked(nanoid).mockReturnValue("run-suppressed");
    mockDeletePrefix.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("writes a suppressed row carrying the entity and the event", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const fake = seededWorld();

    await suppressTriggerRun({
      triggerId: "trigger-1",
      entityId: "card-1",
      eventType: "card.updated",
      eventData: cardData,
    });

    expect(runRow(fake, "run-suppressed")).toMatchObject({
      id: "run-suppressed",
      triggerId: "trigger-1",
      status: "suppressed",
      entityId: "card-1",
      eventType: "card.updated",
      eventData: { id: "card-1" },
      startedAt: NOW,
      createdAt: NOW,
    });
  });

  it("announces the row it wrote", async () => {
    seededWorld();

    await suppressTriggerRun({
      triggerId: "trigger-1",
      entityId: "card-1",
      eventType: "card.updated",
      eventData: cardData,
    });

    expect(mockAnnounce).toHaveBeenCalledTimes(1);
    expect(mockAnnounce).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({
        runId: "run-suppressed",
        status: "suppressed",
      }),
    ]);
  });

  it("trims the Trigger's history with the row it just wrote", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const old = (n: number) => new Date(NOW.getTime() - n * 60 * 60_000);
    const fake = seedDb({
      trigger: [{ id: "trigger-1", workspaceId: "ws-1", maxRunsToKeep: 2 }],
      workspace: [{ id: "ws-1", organizationId: "org-1" }],
      trigger_run: [
        {
          id: "run-1",
          triggerId: "trigger-1",
          status: "success",
          startedAt: old(1),
        },
        {
          id: "run-2",
          triggerId: "trigger-1",
          status: "success",
          startedAt: old(2),
        },
        {
          id: "run-3",
          triggerId: "trigger-1",
          status: "success",
          startedAt: old(3),
        },
      ],
    });

    await suppressTriggerRun({
      triggerId: "trigger-1",
      entityId: "card-1",
      eventType: "card.updated",
      eventData: cardData,
    });

    expect(
      fake.tables.trigger_run
        .filter((run) => run.status !== "suppressed")
        .map((run) => run.id),
    ).toEqual(["run-1", "run-2"]);
  });

  it("budgets suppressed rows separately from the runs they displaced", async () => {
    vi.stubEnv("TRIGGER_BREAKER_SUPPRESSED_RUNS_TO_KEEP", "2");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const old = (n: number) => new Date(NOW.getTime() - n * 60_000);
    const fake = seedDb({
      trigger: [{ id: "trigger-1", workspaceId: "ws-1", maxRunsToKeep: 10 }],
      workspace: [{ id: "ws-1", organizationId: "org-1" }],
      trigger_run: [
        {
          id: "sup-1",
          triggerId: "trigger-1",
          status: "suppressed",
          startedAt: old(1),
        },
        {
          id: "sup-2",
          triggerId: "trigger-1",
          status: "suppressed",
          startedAt: old(2),
        },
        {
          id: "run-1",
          triggerId: "trigger-1",
          status: "success",
          startedAt: old(3),
        },
      ],
    });

    await suppressTriggerRun({
      triggerId: "trigger-1",
      entityId: "card-1",
      eventType: "card.updated",
      eventData: cardData,
    });

    expect(
      fake.tables.trigger_run
        .filter((run) => run.status === "suppressed")
        .map((run) => run.id)
        .sort(),
    ).toEqual(["run-suppressed", "sup-1"]);
    expect(runRow(fake, "run-1")).toBeDefined();
  });

  it("prunes with the file scope, so a pruned run's stored files go too", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const fake = seedDb({
      trigger: [{ id: "trigger-1", workspaceId: "ws-1", maxRunsToKeep: 1 }],
      workspace: [{ id: "ws-1", organizationId: "org-1" }],
      trigger_run: [
        {
          id: "run-old",
          triggerId: "trigger-1",
          status: "success",
          startedAt: new Date(NOW.getTime() - 3 * 60 * 60 * 1000),
        },
        {
          id: "run-new",
          triggerId: "trigger-1",
          status: "success",
          startedAt: new Date(NOW.getTime() - 60_000),
        },
      ],
    });

    await suppressTriggerRun({
      triggerId: "trigger-1",
      entityId: "card-1",
      eventType: "card.updated",
      eventData: cardData,
    });

    expect(
      fake.tables.trigger_run
        .filter((run) => run.status !== "suppressed")
        .map((run) => run.id),
    ).toEqual(["run-new"]);
    expect(mockDeletePrefix.mock.calls.map(([prefix]) => prefix)).toEqual([
      "org-1/ws-1/run-old/",
    ]);
  });

  it("announces nothing and leaves no row when the recording transaction rolls back", async () => {
    const fake = seededWorld();

    await expect(
      db.transaction(async (tx: Tx) => {
        await recordSuppressedTriggerRun(tx, {
          runId: "run-suppressed",
          triggerId: "trigger-1",
          entityId: "card-1",
          eventData: { inputs: {} },
        });
        throw new Error("the acceptance decision rolled back");
      }),
    ).rejects.toThrow("the acceptance decision rolled back");

    expect(runRow(fake, "run-suppressed")).toBeUndefined();
    expect(mockAnnounce).not.toHaveBeenCalled();
  });
});

describe("cancelPendingTriggerRuns", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  it("ends every pending run of the Triggers, and nothing else", async () => {
    const fake = seedDb({
      trigger_run: [
        {
          id: "run-pending",
          triggerId: "t-1",
          status: "pending",
          startedAt: NOW,
        },
        {
          id: "run-running",
          triggerId: "t-1",
          status: "running",
          startedAt: NOW,
        },
        { id: "run-done", triggerId: "t-1", status: "success", startedAt: NOW },
        {
          id: "run-elsewhere",
          triggerId: "t-2",
          status: "pending",
          startedAt: NOW,
        },
      ],
    });

    const ended = await db.transaction((tx: Tx) =>
      cancelPendingTriggerRuns(tx, ["t-1"]),
    );

    expect(ended.map((run) => run.runId)).toEqual(["run-pending"]);
    expect(runRow(fake, "run-pending")?.status).toBe("cancelled");
    expect(runRow(fake, "run-running")?.status).toBe("running");
    expect(runRow(fake, "run-elsewhere")?.status).toBe("pending");
    expect(mockAnnounce).not.toHaveBeenCalled();

    await transactionWithFollowUp(db, (tx) => triggerRunsEnded(tx, ended));

    expect(mockAnnounce).toHaveBeenCalledTimes(1);
    expect(mockAnnounce).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({ runId: "run-pending", status: "cancelled" }),
    ]);
  });
});

describe("retainTriggerRuns", () => {
  const stubRetention = ({
    newest,
    suppressed,
    deleted = [],
    doomed = deleted,
    deletedSuppressed = [],
  }: {
    newest: { id: string }[];
    suppressed: { id: string }[];
    doomed?: { id: string }[];
    deleted?: { id: string }[];
    deletedSuppressed?: { id: string }[];
  }) => {
    mockDb.limit
      .mockResolvedValueOnce(newest)
      .mockResolvedValueOnce(suppressed);
    if (newest.length > 0) mockDb.for.mockResolvedValueOnce(doomed);
    if (doomed.length > 0) {
      mockDb.returning.mockResolvedValueOnce(deleted);
    }
    mockDb.returning.mockResolvedValueOnce(deletedSuppressed);
  };

  const deleteWhere = () => {
    const predicate = renderedWheres()
      .filter(
        (query) =>
          query.sql.includes(`"trigger_run"."started_at" <=`) ||
          query.sql.includes(`"trigger_run"."id" not in`),
      )
      .at(-1);
    if (!predicate) throw new Error("no delete predicate was captured");
    return predicate;
  };

  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
    delegatedAgentSessionIds.mockReset();
    delegatedAgentSessionIds.mockResolvedValue([]);
    mockDeletePrefix.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("keeps every run inside the breaker window, however small maxRunsToKeep is", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
    vi.stubEnv("TRIGGER_BREAKER_WINDOW_SECONDS", "3600");
    stubRetention({ newest: [{ id: "newest" }], suppressed: [] });

    await retainTriggerRuns("trigger-1", 1);

    expect(deleteWhere().sql).toContain(`"trigger_run"."started_at" <=`);
    expect(deleteWhere().params).toContain("2026-01-01T11:00:00.000Z");
  });

  it("carries no more ids into the delete than maxRunsToKeep", async () => {
    stubRetention({
      newest: [{ id: "newest" }, { id: "newer" }],
      suppressed: [],
    });

    await retainTriggerRuns("trigger-1", 2);

    expect(deleteWhere().sql).toMatch(
      /"trigger_run"\."id" not in \(\$\d+, \$\d+\)/,
    );
    expect(deleteWhere().params).toEqual(
      expect.arrayContaining(["newest", "newer"]),
    );
    expect(mockDb.select).toHaveBeenCalledTimes(3);
  });

  it("derives the kept window from the configured breaker window", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
    vi.stubEnv("TRIGGER_BREAKER_WINDOW_SECONDS", "60");
    stubRetention({ newest: [{ id: "newest" }], suppressed: [] });

    await retainTriggerRuns("trigger-1", 1);

    expect(deleteWhere().sql).toContain(`"trigger_run"."started_at" <=`);
    expect(deleteWhere().params).toContain("2026-01-01T11:59:00.000Z");
  });

  it("budgets suppressed rows separately from maxRunsToKeep", async () => {
    vi.stubEnv("TRIGGER_BREAKER_SUPPRESSED_RUNS_TO_KEEP", "1");
    stubRetention({
      newest: [{ id: "newest" }],
      suppressed: [{ id: "suppressed-newest" }],
    });

    await retainTriggerRuns("trigger-1", 1);

    expect(deleteWhere()).toEqual({
      sql:
        `("trigger_run"."trigger_id" = $1 and ` +
        `"trigger_run"."status" = $2 and "trigger_run"."id" not in ($3))`,
      params: ["trigger-1", "suppressed", "suppressed-newest"],
    });
  });

  it("never prunes a run still in flight, however old", async () => {
    stubRetention({ newest: [{ id: "newest" }], suppressed: [] });

    await retainTriggerRuns("trigger-1", 1);

    expect(deleteWhere().sql).toContain(`"trigger_run"."status" not in`);
    expect(deleteWhere().params).toEqual(
      expect.arrayContaining(["pending", "running"]),
    );
  });

  it("does not prune when the Trigger holds fewer rows than either budget", async () => {
    mockDb.limit.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    await retainTriggerRuns("trigger-1", 10);

    expect(mockDb.delete).not.toHaveBeenCalled();
  });

  it("still budgets suppressed rows when maxRunsToKeep is zero", async () => {
    vi.stubEnv("TRIGGER_BREAKER_SUPPRESSED_RUNS_TO_KEEP", "1");
    mockDb.limit.mockResolvedValueOnce([{ id: "suppressed-newest" }]);
    mockDb.returning.mockResolvedValueOnce([]);

    await retainTriggerRuns("trigger-1", 0);

    expect(deleteWhere()).toEqual({
      sql:
        `("trigger_run"."trigger_id" = $1 and ` +
        `"trigger_run"."status" = $2 and "trigger_run"."id" not in ($3))`,
      params: ["trigger-1", "suppressed", "suppressed-newest"],
    });
  });

  it("deletes the stored files under each pruned run Session's prefix", async () => {
    stubRetention({
      newest: [{ id: "newest" }],
      suppressed: [],
      deleted: [{ id: "run-1" }, { id: "run-2" }],
    });

    await retainTriggerRuns("trigger-1", 1, {
      orgId: "org-1",
      workspaceId: "ws-1",
    });

    expect(
      mockDeletePrefix.mock.calls.map(([prefix]) => prefix).sort(),
    ).toEqual(["org-1/ws-1/run-1/", "org-1/ws-1/run-2/"]);
  });

  it("deletes the stored files of pruned runs' delegated Sessions too", async () => {
    stubRetention({
      newest: [{ id: "newest" }],
      suppressed: [],
      doomed: [{ id: "run-1" }, { id: "run-2" }],
      deleted: [{ id: "run-1" }, { id: "run-2" }],
    });
    delegatedAgentSessionIds.mockResolvedValueOnce(["del-1", "del-2"]);

    await retainTriggerRuns("trigger-1", 1, {
      orgId: "org-1",
      workspaceId: "ws-1",
    });

    expect(delegatedAgentSessionIds).toHaveBeenCalledWith(expect.anything(), [
      "run-1",
      "run-2",
    ]);
    expect(
      mockDeletePrefix.mock.calls.map(([prefix]) => prefix).sort(),
    ).toEqual([
      "org-1/ws-1/del-1/",
      "org-1/ws-1/del-2/",
      "org-1/ws-1/run-1/",
      "org-1/ws-1/run-2/",
    ]);
  });

  it("deletes exactly the runs it selected and locked, skipping the delete when none qualify", async () => {
    stubRetention({
      newest: [{ id: "newest" }],
      suppressed: [],
      doomed: [{ id: "run-old" }, { id: "run-older" }],
      deleted: [{ id: "run-old" }, { id: "run-older" }],
    });

    await retainTriggerRuns("trigger-1", 1, {
      orgId: "org-1",
      workspaceId: "ws-1",
    });

    const deleteWheres = renderedWheres().filter((query) =>
      query.sql.includes(`"trigger_run"."id" in`),
    );
    expect(deleteWheres).toHaveLength(1);
    expect(deleteWheres[0]?.params).toEqual(
      expect.arrayContaining(["run-old", "run-older"]),
    );

    resetMockDb();
    vi.clearAllMocks();
    stubRetention({
      newest: [{ id: "newest" }],
      suppressed: [],
      doomed: [],
    });
    await retainTriggerRuns("trigger-1", 1, {
      orgId: "org-1",
      workspaceId: "ws-1",
    });
    expect(mockDb.delete).not.toHaveBeenCalled();
  });

  it("logs a storage failure without failing the prune", async () => {
    stubRetention({
      newest: [{ id: "newest" }],
      suppressed: [],
      deleted: [{ id: "run-1" }],
    });
    mockDeletePrefix.mockRejectedValue(new Error("storage down"));

    await expect(
      retainTriggerRuns("trigger-1", 1, {
        orgId: "org-1",
        workspaceId: "ws-1",
      }),
    ).resolves.toBeUndefined();

    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ prefix: "org-1/ws-1/run-1/" }),
      "Failed to delete files from storage",
    );
  });

  it("logs a failed scope lookup without failing the prune", async () => {
    stubRetention({
      newest: [{ id: "newest" }],
      suppressed: [],
      deleted: [{ id: "run-1" }],
    });
    mockDb.limit.mockRejectedValueOnce(new Error("database down"));

    await expect(retainTriggerRuns("trigger-1", 1)).resolves.toBeUndefined();

    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ triggerId: "trigger-1" }),
      "Failed to resolve a Trigger's scope for run file deletion",
    );
    expect(mockDeletePrefix).not.toHaveBeenCalled();
  });
});

describe("the lifecycle's monopoly", () => {
  const sourceRoot = fileURLToPath(new URL("../", import.meta.url));

  const productionSources = (): { file: string; text: string }[] => {
    const files: { file: string; text: string }[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(path);
          continue;
        }
        if (!entry.name.endsWith(".ts") || entry.name.includes(".test.")) {
          continue;
        }
        if (entry.name.endsWith(".test-fixtures.ts")) continue;
        files.push({ file: path, text: readFileSync(path, "utf8") });
      }
    };
    walk(sourceRoot);
    return files;
  };

  const sources = productionSources();
  const lifecycle = join(sourceRoot, "services/trigger-run-lifecycle.ts");
  const announce = join(sourceRoot, "services/trigger-run-announce.ts");

  it("is the only production module that writes a Trigger run's status", () => {
    const writesStatus = (text: string): boolean => {
      if (/\.insert\(\s*triggerRunTable\b/.test(text)) return true;
      for (const statement of text.matchAll(
        /\.update\(\s*triggerRunTable\b[\s\S]*?\.where\(/g,
      )) {
        if (/\bstatus\s*:/.test(statement[0])) return true;
      }
      return false;
    };

    const writers = sources
      .filter(({ text }) => writesStatus(text))
      .map(({ file }) => file);

    expect(writers).toEqual([lifecycle]);
  });

  it("is the only production module that imports the announcement or retention", () => {
    const users = sources
      .filter(({ file }) => file !== lifecycle && file !== announce)
      .filter(({ text }) =>
        /announceTriggerRunsEnded|endedTriggerRunColumns|retainTriggerRuns/.test(
          text,
        ),
      )
      .map(({ file }) => file);

    expect(users).toEqual([]);
  });

  it("defines the pending/running predicate once", () => {
    const schema = join(sourceRoot, "db/schema.ts");
    const restatements = sources
      .filter(({ file }) => file !== lifecycle && file !== schema)
      .filter(({ text }) =>
        /\[\s*["']pending["']\s*,\s*["']running["']\s*\]|['"]pending['"],\s*['"]running['"]/.test(
          text,
        ),
      )
      .map(({ file }) => file);

    expect(restatements).toEqual([]);
  });

  it("keeps the internal names out of every other module's imports", () => {
    const declarations = ["announceTriggerRunsEnded", "endedTriggerRunColumns"];
    const importers = sources
      .filter(({ file }) => file !== lifecycle && file !== announce)
      .filter(({ text }) =>
        declarations.some((name) =>
          new RegExp(`import[\\s\\S]*\\b${name}\\b[\\s\\S]*?from`).test(text),
        ),
      )
      .map(({ file }) => file);

    expect(importers).toEqual([]);
  });
});
