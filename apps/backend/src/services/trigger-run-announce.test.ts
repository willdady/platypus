import { describe, it, expect, beforeEach, vi } from "vitest";
import { dbError, mockDb, resetMockDb, seedDb } from "../test-utils.ts";
import { mockLogger } from "../test-setup.ts";

const { mockDispatchWebhookEvent } = vi.hoisted(() => ({
  mockDispatchWebhookEvent: vi.fn(),
}));

vi.mock("./event-dispatch.ts", () => ({
  dispatchWebhookEvent: mockDispatchWebhookEvent,
}));

import { announceTriggerRunsEnded as announceInTransaction } from "./trigger-run-announce.ts";
import { db } from "../index.ts";
import { transactionWithFollowUp } from "../db/transaction.ts";

const announce = (runs: Parameters<typeof announceInTransaction>[1]) =>
  transactionWithFollowUp(db, (tx) => announceInTransaction(tx, runs));

const startedAt = new Date("2026-01-01T00:00:00Z");
const completedAt = new Date("2026-01-01T00:01:00Z");

const endedRun = (over: Record<string, unknown> = {}) => ({
  runId: "run-1",
  triggerId: "trigger-1",
  status: "failed",
  startedAt,
  completedAt,
  errorMessage: "boom",
  eventType: "card.updated",
  entityId: "card-1",
  unloadedToolSets: [
    { toolSetId: "mcp-1", name: "Jira", reason: "unreachable" as const },
  ],
  failedToolCalls: 2,
  ...over,
});

const triggerRow = (over: Record<string, unknown> = {}) => ({
  id: "trigger-1",
  name: "Card triage",
  type: "event",
  agentId: "agent-1",
  workspaceId: "ws-1",
  organizationId: "org-1",
  ...over,
});

describe("announceTriggerRunsEnded", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  it("delivers the run's terminal event with its Trigger's coordinates", async () => {
    mockDb.where.mockResolvedValueOnce([triggerRow()]);

    await announce([endedRun()]);

    expect(mockDispatchWebhookEvent).toHaveBeenCalledTimes(1);
    expect(mockDispatchWebhookEvent).toHaveBeenCalledWith(
      expect.anything(),
      "org-1",
      "ws-1",
      {
        event: "trigger_run.failed",
        data: {
          runId: "run-1",
          status: "failed",
          startedAt,
          completedAt,
          errorMessage: "boom",
          triggerId: "trigger-1",
          triggerName: "Card triage",
          triggerType: "event",
          agentId: "agent-1",
          eventType: "card.updated",
          entityId: "card-1",
          unloadedToolSets: [
            { toolSetId: "mcp-1", name: "Jira", reason: "unreachable" },
          ],
          failedToolCalls: 2,
        },
      },
    );
  });

  it.each([
    ["success", "trigger_run.succeeded"],
    ["failed", "trigger_run.failed"],
  ] as const)(
    "names the Fallback switch on a %s run that switched",
    async (status, event) => {
      mockDb.where.mockResolvedValueOnce([triggerRow()]);
      const fallback = {
        from: { providerId: "p1", model: "m1" },
        to: { providerId: "p2", model: "m2" },
      };

      await announce([
        endedRun({ status, errorMessage: null, stats: { fallback } }),
      ]);

      const payload = mockDispatchWebhookEvent.mock
        .calls[0]?.[3] as unknown as {
        event: string;
        data: { fallback: unknown };
      };
      expect(payload.event).toBe(event);
      expect(payload.data.fallback).toEqual(fallback);
    },
  );

  it("omits the Fallback field on a run that never switched", async () => {
    mockDb.where.mockResolvedValueOnce([triggerRow()]);

    await announce([
      endedRun({ status: "success", errorMessage: null, stats: { steps: 1 } }),
    ]);

    expect(
      JSON.stringify(mockDispatchWebhookEvent.mock.calls[0]?.[3] as unknown),
    ).not.toContain('"fallback"');
  });

  it.each([
    ["success", "trigger_run.succeeded"],
    ["failed", "trigger_run.failed"],
    ["cancelled", "trigger_run.cancelled"],
    ["suppressed", "trigger_run.suppressed"],
  ])("names a %s run %s", async (status, event) => {
    mockDb.where.mockResolvedValueOnce([triggerRow()]);

    await announce([endedRun({ status })]);

    expect(mockDispatchWebhookEvent).toHaveBeenCalledWith(
      expect.anything(),
      "org-1",
      "ws-1",
      expect.objectContaining({
        event,
        data: expect.objectContaining({ status }) as unknown,
      }),
    );
  });

  it("announces each of several runs once", async () => {
    // why: each run is announced in its own savepoint, so each looks up its Trigger
    mockDb.where
      .mockResolvedValueOnce([triggerRow()])
      .mockResolvedValueOnce([triggerRow()]);

    await announce([
      endedRun({ runId: "run-1" }),
      endedRun({ runId: "run-2" }),
    ]);

    const runIds = mockDispatchWebhookEvent.mock.calls.map(
      (call) => (call[3] as { data: { runId: string } }).data.runId,
    );
    expect(runIds).toEqual(["run-1", "run-2"]);
  });

  it("announces nothing for a run whose Trigger was deleted", async () => {
    mockDb.where.mockResolvedValueOnce([]);

    await announce([endedRun()]);

    expect(mockDispatchWebhookEvent).not.toHaveBeenCalled();
    expect(mockLogger.error).not.toHaveBeenCalled();
  });

  it("announces nothing for a run that has not ended", async () => {
    mockDb.where.mockResolvedValueOnce([triggerRow()]);

    await announce([endedRun({ status: "running" })]);

    expect(mockDispatchWebhookEvent).not.toHaveBeenCalled();
  });

  it("does not query for an empty batch", async () => {
    await announce([]);

    expect(mockDb.select).not.toHaveBeenCalled();
  });

  it("logs rather than throws when the lookup fails", async () => {
    mockDb.where.mockRejectedValueOnce(dbError("08006", "db down"));

    await expect(announce([endedRun()])).resolves.toBeUndefined();

    expect(mockLogger.error).toHaveBeenCalled();
    expect(mockDispatchWebhookEvent).not.toHaveBeenCalled();
  });
});

const seedAnnouncement = (trigger: Record<string, unknown> = {}) =>
  seedDb({
    trigger: [triggerRow(trigger)],
    workspace: [{ id: "ws-1", organizationId: "org-1" }],
    notification: [],
  });

describe("announceTriggerRunsEnded: a failed run's Notification", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  it("posts one Notification from Platypus, naming the Trigger and the reason", async () => {
    const fake = seedAnnouncement();

    await announce([endedRun()]);

    expect(fake.tables.notification).toEqual([
      expect.objectContaining({
        workspaceId: "ws-1",
        agentId: null,
        title: "Trigger run failed: Card triage",
        body: "boom",
        sourceTriggerRunId: "run-1",
      }),
    ]);
  });

  it.each([null, ""])(
    "falls back to a plain body when the run recorded no error message (%j)",
    async (errorMessage) => {
      const fake = seedAnnouncement();

      await announce([endedRun({ errorMessage })]);

      expect(fake.tables.notification).toHaveLength(1);
      expect(fake.tables.notification[0]?.body).toEqual(
        "The run failed without an error message.",
      );
    },
  );

  it("stores the run's error verbatim, without unescaping it", async () => {
    const fake = seedAnnouncement();
    const reason = 'provider said {"detail":"line\\nbreak"}';

    await announce([endedRun({ errorMessage: reason })]);

    expect(fake.tables.notification[0]?.body).toBe(reason);
  });

  it.each(["success", "cancelled", "suppressed"])(
    "posts no Notification for a %s run",
    async (status) => {
      const fake = seedAnnouncement();

      await announce([endedRun({ status })]);

      expect(fake.tables.notification).toHaveLength(0);
    },
  );

  it("posts one Notification per failed run", async () => {
    const fake = seedAnnouncement();

    await announce([
      endedRun({ runId: "run-1" }),
      endedRun({ runId: "run-2" }),
    ]);

    expect(
      fake.tables.notification.map((row) => row.sourceTriggerRunId),
    ).toEqual(["run-1", "run-2"]);
  });

  it("posts nothing for a run whose Trigger was deleted", async () => {
    const fake = seedDb({ notification: [] });

    await announce([endedRun()]);

    expect(fake.tables.notification).toHaveLength(0);
  });

  it("delivers only the trigger_run.failed event, never a notification one", async () => {
    seedAnnouncement();

    await announce([endedRun()]);

    expect(mockDispatchWebhookEvent).toHaveBeenCalledTimes(1);
    expect(mockDispatchWebhookEvent).toHaveBeenCalledWith(
      expect.anything(),
      "org-1",
      "ws-1",
      expect.objectContaining({ event: "trigger_run.failed" }) as unknown,
    );
  });

  it("logs a failed insert rather than throwing, and still delivers the Webhook event", async () => {
    seedDb(
      {
        trigger: [triggerRow()],
        workspace: [{ id: "ws-1", organizationId: "org-1" }],
      },
      {
        onInsert: (table) => {
          if (table === "notification") throw dbError("08006", "db down");
        },
      },
    );

    await expect(announce([endedRun()])).resolves.toBeUndefined();

    expect(mockLogger.error).toHaveBeenCalled();
    expect(mockDispatchWebhookEvent).toHaveBeenCalledTimes(1);
  });
});
