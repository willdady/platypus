import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { seedA2aWorkspace } from "./a2a.test-fixtures.ts";
import {
  outbox as outboxTable,
  triggerRun as triggerRunTable,
} from "../db/schema.ts";
import { cardEvent } from "../test-utils.ts";
import type { EventTriggerEventPayload } from "@platypus/schemas";
import type { Tx } from "../index.ts";
import { mockLogger } from "../test-setup.ts";

const { holder, mockFireTrigger } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  mockFireTrigger:
    vi.fn<(trigger: unknown, cause: unknown) => Promise<string>>(),
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("./trigger-firing.ts", () => ({
  fireTrigger: mockFireTrigger,
}));

import {
  debounceTriggerExecution,
  clearPendingTriggers,
  DEBOUNCE_MS,
} from "./event-trigger-debounce.ts";
import { retryDelayMs, sweepOutbox } from "./outbox.ts";
import { endTriggerRun } from "./trigger-run-lifecycle.ts";
import { inFollowUpTransaction } from "../db/transaction.test-fixtures.ts";
import { currentEventRunHooks } from "./event-run-hooks.ts";

let pg: PGlite;

const db = () => holder.db!;

const eventContext = (
  over: Partial<
    Extract<EventTriggerEventPayload, { event: "card.updated" }>["data"]
  > = {},
) => ({
  payload: cardEvent("card.updated", over),
  entityId: "card-1",
});

const queue = (
  over: { key?: string; context?: ReturnType<typeof eventContext> } = {},
) =>
  inFollowUpTransaction((transaction) =>
    debounceTriggerExecution(transaction, {
      key: over.key ?? "trigger-1:card-1",
      trigger: { id: "trigger-1", agentId: "agent-1" },
      orgId: "org-1",
      workspaceId: "ws-1",
      eventContext: over.context ?? eventContext(),
      event: "card.updated",
      causingAgents: [],
      originatingTriggerId: undefined,
    }),
  );

const outboxRows = () => db().select().from(outboxTable);

beforeAll(async () => {
  pg = await migratedPglite();
  await seedA2aWorkspace(pg);
  await pg.exec(`
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('trigger-1', 'ws-1', 'agent-1', 'event', 'Watch cards', 'Handle it', '{"events":["card.updated"]}');
  `);
  holder.db = drizzle(pg);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  clearPendingTriggers();
  mockFireTrigger.mockResolvedValue("ran");
  await pg.exec(`
    DELETE FROM "outbox";
    UPDATE "trigger" SET "enabled" = true WHERE "id" = 'trigger-1';
  `);
});

afterEach(() => {
  clearPendingTriggers();
  vi.useRealTimers();
});

describe("event-trigger-debounce", () => {
  it("queues one pending row with a five-second window and ten-minute expiry", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date("2026-01-01T12:00:00.000Z");
    vi.setSystemTime(now);

    const result = await queue();

    expect(result).toEqual({ coalesced: false, eventsFolded: 1 });
    const rows = await outboxRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "event_trigger",
      key: "trigger-1:card-1",
      status: "pending",
      availableAt: new Date(now.getTime() + DEBOUNCE_MS),
      expiresAt: new Date(now.getTime() + DEBOUNCE_MS + 10 * 60 * 1000),
    });
  });

  it("coalesces a burst into one pending event and unions changedFields", async () => {
    const first = await queue({
      context: eventContext({ changedFields: ["body"] }),
    });
    const second = await queue({
      context: eventContext({ changedFields: ["assignees"] }),
    });

    expect(first).toMatchObject({ coalesced: false, eventsFolded: 1 });
    expect(second).toMatchObject({ coalesced: true, eventsFolded: 2 });
    const rows = await outboxRows();
    expect(rows).toHaveLength(1);
    const payload = rows[0].payload as {
      eventsFolded: number;
      eventContext: { payload: { data: { changedFields: string[] } } };
    };
    expect(payload.eventsFolded).toBe(2);
    expect(payload.eventContext.payload.data.changedFields.sort()).toEqual([
      "assignees",
      "body",
    ]);
    expect(mockLogger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        debounceKey: "trigger-1:card-1",
        eventsFolded: 2,
      }),
      "Event trigger burst coalesced",
    );
  });

  it("does not coalesce different records or Triggers", async () => {
    await queue({ key: "trigger-1:card-1" });
    await queue({ key: "trigger-2:card-1" });
    await queue({ key: "trigger-1:card-2" });

    expect(await outboxRows()).toHaveLength(3);
  });

  it("does not fire before the window closes, then fires once", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date("2026-01-01T12:00:00.000Z");
    vi.setSystemTime(now);

    await queue();
    clearPendingTriggers();

    await sweepOutbox(new Date(now.getTime() + 1_000));
    expect(mockFireTrigger).not.toHaveBeenCalled();

    await sweepOutbox(new Date(now.getTime() + DEBOUNCE_MS));
    expect(mockFireTrigger).toHaveBeenCalledTimes(1);
    expect(mockFireTrigger).toHaveBeenCalledWith(
      expect.objectContaining({ id: "trigger-1", enabled: true }),
      expect.objectContaining({ kind: "event", entityId: "card-1" }),
    );
    expect(await outboxRows()).toHaveLength(0);

    await sweepOutbox(new Date(now.getTime() + DEBOUNCE_MS + 1_000));
    expect(mockFireTrigger).toHaveBeenCalledTimes(1);
  });

  it("a coalesced event survives a restart and fires once", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date("2026-01-01T12:00:00.000Z");
    vi.setSystemTime(now);

    await queue();
    await queue();
    clearPendingTriggers();

    const afterRestart = new Date(now.getTime() + DEBOUNCE_MS + 1_000);
    vi.setSystemTime(afterRestart);
    await sweepOutbox(afterRestart);
    await sweepOutbox(afterRestart);

    expect(mockFireTrigger).toHaveBeenCalledTimes(1);
  });

  it("drops a pending event whose window closed more than ten minutes ago", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date("2026-01-01T12:00:00.000Z");
    vi.setSystemTime(now);

    await queue();
    clearPendingTriggers();

    const tooLate = new Date(now.getTime() + DEBOUNCE_MS + 10 * 60 * 1000 + 1);
    await sweepOutbox(tooLate);

    expect(mockFireTrigger).not.toHaveBeenCalled();
    expect(await outboxRows()).toHaveLength(0);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "event_trigger", reason: "expired" }),
      "Dropped an expired outbox row",
    );
  });

  it("coalesces two events for one Trigger and record received concurrently", async () => {
    await Promise.all([
      queue({ context: eventContext({ changedFields: ["body"] }) }),
      queue({ context: eventContext({ changedFields: ["title"] }) }),
    ]);
    clearPendingTriggers();

    expect(await outboxRows()).toHaveLength(1);
    const due = new Date(Date.now() + DEBOUNCE_MS + 1_000);
    await Promise.all([sweepOutbox(due), sweepOutbox(due)]);
    expect(mockFireTrigger).toHaveBeenCalledTimes(1);
  });

  it("skips a Trigger disabled during the window and logs skipped_inactive", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date("2026-01-01T12:00:00.000Z");
    vi.setSystemTime(now);

    await queue();
    clearPendingTriggers();
    await pg.exec(
      `UPDATE "trigger" SET "enabled" = false WHERE "id" = 'trigger-1'`,
    );

    await sweepOutbox(new Date(now.getTime() + DEBOUNCE_MS));
    expect(mockFireTrigger).not.toHaveBeenCalled();
    expect(mockLogger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        triggerId: "trigger-1",
        decision: "skipped_inactive",
      }),
      "Event trigger dispatch decision",
    );
  });

  it("logs the run as fired only when it starts", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date("2026-01-01T12:00:00.000Z");
    vi.setSystemTime(now);

    await queue();
    clearPendingTriggers();
    expect(mockLogger.info).not.toHaveBeenCalledWith(
      expect.objectContaining({ decision: "fired" }),
      "Event trigger dispatch decision",
    );

    await sweepOutbox(new Date(now.getTime() + DEBOUNCE_MS));
    expect(mockLogger.info).toHaveBeenCalledWith(
      expect.objectContaining({ triggerId: "trigger-1", decision: "fired" }),
      "Event trigger dispatch decision",
    );
  });

  it("keeps an event due when its run cannot be recorded, and fires it once", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date("2026-01-01T12:00:00.000Z");
    vi.setSystemTime(now);

    await queue();
    clearPendingTriggers();
    mockFireTrigger.mockRejectedValueOnce(new Error("crash before run"));

    const due = new Date(now.getTime() + DEBOUNCE_MS);
    await sweepOutbox(due);

    expect(mockFireTrigger).toHaveBeenCalledTimes(1);
    expect(await outboxRows()).toHaveLength(1);
    expect((await outboxRows())[0].status).toBe("pending");

    // why: a failed firing backs off rather than retrying on the next sweep
    await sweepOutbox(due);
    expect(mockFireTrigger).toHaveBeenCalledTimes(1);

    await sweepOutbox(new Date(due.getTime() + retryDelayMs(1)));

    expect(mockFireTrigger).toHaveBeenCalledTimes(2);
    expect(await outboxRows()).toHaveLength(0);
  });

  it("settles the event's outbox row even when the run's prune fails", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date("2026-01-01T12:00:00.000Z");
    vi.setSystemTime(now);

    await queue();
    clearPendingTriggers();
    const pruneFinished = Promise.withResolvers<void>();
    mockFireTrigger.mockImplementationOnce(async () => {
      try {
        const hooks = currentEventRunHooks();
        await db().transaction(async (tx) => {
          await tx.insert(triggerRunTable).values({
            id: "run-1",
            triggerId: "trigger-1",
            status: "running",
            runClaim: "claim-1",
            startedAt: new Date(),
          });
          await hooks?.onRunRecorded?.(tx as unknown as Tx);
        });
        hooks?.onRunCommitted?.();
        await pg.exec(`ALTER TABLE "trigger" RENAME TO "trigger_unavailable"`);
        await endTriggerRun({
          runId: "run-1",
          status: "succeeded",
          stats: {},
          eventsTruncated: false,
          failedToolCalls: 0,
          claimToken: "claim-1",
        });
        return "ran";
      } finally {
        pruneFinished.resolve();
      }
    });

    const due = new Date(now.getTime() + DEBOUNCE_MS);
    try {
      await sweepOutbox(due);
      await pruneFinished.promise;
    } finally {
      await pg.exec(
        `ALTER TABLE IF EXISTS "trigger_unavailable" RENAME TO "trigger"`,
      );
    }

    expect(await outboxRows()).toHaveLength(0);
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ triggerId: "trigger-1" }),
      "Failed to retain trigger runs",
    );
    expect(mockFireTrigger).toHaveBeenCalledTimes(1);

    await sweepOutbox(new Date(due.getTime() + retryDelayMs(1)));

    expect(mockFireTrigger).toHaveBeenCalledTimes(1);
    expect(await outboxRows()).toHaveLength(0);
  });

  it("does not fire the event again while the run's end and prune are still pending", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date("2026-01-01T12:00:00.000Z");
    vi.setSystemTime(now);

    await queue();
    clearPendingTriggers();
    const endPending = Promise.withResolvers<void>();
    mockFireTrigger.mockImplementationOnce(async () => {
      const hooks = currentEventRunHooks();
      await db().transaction(async (tx) => {
        await tx.insert(triggerRunTable).values({
          id: "run-slow",
          triggerId: "trigger-1",
          status: "running",
          runClaim: "claim-slow",
          startedAt: new Date(),
        });
        await hooks?.onRunRecorded?.(tx as unknown as Tx);
      });
      hooks?.onRunCommitted?.();
      await endPending.promise;
      return "ran";
    });

    const due = new Date(now.getTime() + DEBOUNCE_MS);
    await sweepOutbox(due);
    await sweepOutbox(new Date(due.getTime() + retryDelayMs(1)));

    expect(mockFireTrigger).toHaveBeenCalledTimes(1);
    expect(await outboxRows()).toHaveLength(0);
    endPending.resolve();
  });

  it("keeps an event due when the run-record transaction rolls back after settling", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date("2026-01-01T12:00:00.000Z");
    vi.setSystemTime(now);

    await queue();
    clearPendingTriggers();
    mockFireTrigger.mockImplementationOnce(async () => {
      const hooks = currentEventRunHooks();
      await db().transaction(async (tx) => {
        await hooks?.onRunRecorded?.(tx as unknown as Tx);
        throw new Error("crash before commit");
      });
      return "ran";
    });

    const due = new Date(now.getTime() + DEBOUNCE_MS);
    await sweepOutbox(due);

    expect(mockFireTrigger).toHaveBeenCalledTimes(1);
    expect(await outboxRows()).toHaveLength(1);
    expect((await outboxRows())[0].status).toBe("pending");

    // why: a failed firing backs off rather than retrying on the next sweep
    await sweepOutbox(due);
    expect(mockFireTrigger).toHaveBeenCalledTimes(1);

    await sweepOutbox(new Date(due.getTime() + retryDelayMs(1)));

    expect(mockFireTrigger).toHaveBeenCalledTimes(2);
    expect(await outboxRows()).toHaveLength(0);
  });
});
