import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterAll,
  afterEach,
  vi,
} from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import {
  agentSession as agentSessionTable,
  trigger as triggerTable,
  triggerRun as triggerRunTable,
} from "../db/schema.ts";
import { getStorage } from "../storage/index.ts";

const { holder, mockFireTrigger } = vi.hoisted(() => {
  const holder: { db?: ReturnType<typeof drizzle> } = {};
  return { holder, mockFireTrigger: vi.fn() };
});
vi.mock("../index.ts", () => ({
  get db() {
    return holder.db;
  },
}));
vi.mock("../services/trigger-firing.ts", () => ({
  fireTrigger: mockFireTrigger,
}));

const { processDueTriggers, reapFiredOneOffTriggers, recoverStuckTriggers } =
  await import("./scheduler.ts");
const { retainTriggerRuns } =
  await import("../services/trigger-run-lifecycle.ts");

const NOW = new Date("2026-08-30T12:00:30.000Z");
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
const hourly = {
  cronExpression: "0 * * * *",
  timezone: "UTC",
  isOneOff: false,
};

let pg: PGlite;
let db: ReturnType<typeof drizzle>;
beforeAll(async () => {
  pg = await migratedPglite();
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'org-1', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || 'ws-1', 'ws-1', 'provider', 'p1');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p1', 'Helper', 'Helps', 'm', 0);
  `);
  db = drizzle(pg);
  holder.db = db;
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mockFireTrigger.mockResolvedValue("ran");
  await pg.exec(
    `DELETE FROM "agent_session"; DELETE FROM "trigger_run"; DELETE FROM "trigger";`,
  );
});
afterEach(() => {
  vi.useRealTimers();
});

const seedTrigger = (
  id: string,
  over: Partial<typeof triggerTable.$inferInsert> = {},
) =>
  db.insert(triggerTable).values({
    id,
    workspaceId: "ws-1",
    agentId: "agent-1",
    type: "cron",
    name: id,
    instruction: "Do it",
    config: hourly,
    nextRunAt: minutesAgo(1),
    ...over,
  });

const seedRunning = (triggerId: string, startedAt = minutesAgo(2)) =>
  db.insert(triggerRunTable).values({
    id: `run-${triggerId}`,
    triggerId,
    status: "running",
    startedAt,
  });

const row = async (id: string) => {
  const [r] = await db
    .select()
    .from(triggerTable)
    .where(eq(triggerTable.id, id));
  return r;
};

const firedIds = () =>
  mockFireTrigger.mock.calls.map(([t]) => (t as { id: string }).id).sort();

describe("processDueTriggers", () => {
  it("claims the oldest due Triggers up to the limit, writing each one's next slot", async () => {
    for (let i = 9; i >= 0; i--) {
      await seedTrigger(`t${i}`, { nextRunAt: minutesAgo(10 - i) });
    }

    await processDueTriggers();

    expect(firedIds()).toEqual(["t0", "t1", "t2", "t3", "t4"]);
    for (let i = 0; i < 5; i++) {
      expect((await row(`t${i}`)).nextRunAt).toEqual(
        new Date("2026-08-30T13:00:00.000Z"),
      );
    }
    for (let i = 5; i < 10; i++) {
      expect((await row(`t${i}`)).nextRunAt).toEqual(minutesAgo(10 - i));
    }
  });

  it("hands fireTrigger the claimed row, its next schedule already written", async () => {
    await seedTrigger("t1");

    await processDueTriggers();

    expect(mockFireTrigger).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "t1",
        nextRunAt: new Date("2026-08-30T13:00:00.000Z"),
      }),
      { kind: "cron" },
    );
  });

  it("claims nothing while the limit's worth of Cron runs are running", async () => {
    for (let i = 0; i < 5; i++) {
      await seedTrigger(`busy${i}`, { nextRunAt: new Date(NOW.getTime() + 1) });
      await seedRunning(`busy${i}`);
    }
    await seedTrigger("t1");

    await processDueTriggers();

    expect(mockFireTrigger).not.toHaveBeenCalled();
    expect((await row("t1")).nextRunAt).toEqual(minutesAgo(1));
  });

  it("does not count Event Trigger runs against the limit", async () => {
    for (let i = 0; i < 4; i++) {
      await seedTrigger(`busy${i}`, { nextRunAt: new Date(NOW.getTime() + 1) });
      await seedRunning(`busy${i}`);
    }
    await seedTrigger("ev", {
      type: "event",
      config: { events: ["card.created"] },
      nextRunAt: null,
    });
    await seedRunning("ev");
    await seedTrigger("t1");

    await processDueTriggers();

    expect(firedIds()).toEqual(["t1"]);
  });

  it("disables a one-off at claim", async () => {
    await seedTrigger("once", { config: { ...hourly, isOneOff: true } });

    await processDueTriggers();

    expect(firedIds()).toEqual(["once"]);
    expect(await row("once")).toMatchObject({
      enabled: false,
      nextRunAt: null,
      firedAt: NOW,
    });
  });

  it("creates a pending run atomically with the one-off claim, and hands fire its id", async () => {
    await seedTrigger("once", { config: { ...hourly, isOneOff: true } });

    await processDueTriggers();

    // why: fireTrigger is mocked, so nothing adopts the row; it must already exist as pending
    const runs = await db
      .select()
      .from(triggerRunTable)
      .where(eq(triggerRunTable.triggerId, "once"));
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: "pending" });
    expect(mockFireTrigger).toHaveBeenCalledWith(
      expect.objectContaining({ id: "once" }),
      { kind: "cron", runId: runs[0].id },
    );
  });

  it("skips a firing whose previous run is still going, without taking a slot", async () => {
    await seedTrigger("overlap", { nextRunAt: minutesAgo(30) });
    await seedRunning("overlap");
    for (let i = 0; i < 4; i++) await seedTrigger(`t${i}`);

    await processDueTriggers();

    expect(firedIds()).toEqual(["t0", "t1", "t2", "t3"]);
    expect((await row("overlap")).nextRunAt).toEqual(
      new Date("2026-08-30T13:00:00.000Z"),
    );
  });

  it("runs a Trigger that waited for a slot once, scheduling from the claim", async () => {
    await seedTrigger("late", {
      config: {
        cronExpression: "*/5 * * * *",
        timezone: "UTC",
        isOneOff: false,
      },
      nextRunAt: minutesAgo(20),
    });

    await processDueTriggers();
    await processDueTriggers();

    expect(firedIds()).toEqual(["late"]);
    expect((await row("late")).nextRunAt).toEqual(
      new Date("2026-08-30T12:05:00.000Z"),
    );
  });

  it("fires a Trigger once when two ticks race for it", async () => {
    await seedTrigger("t1");

    await Promise.all([processDueTriggers(), processDueTriggers()]);

    expect(firedIds()).toEqual(["t1"]);
  });

  it("returns without waiting for the runs it started", async () => {
    await seedTrigger("t1");
    mockFireTrigger.mockReturnValue(new Promise(() => {}));

    await processDueTriggers();

    expect(firedIds()).toEqual(["t1"]);
  });

  it("disables a one-off at claim even when its next slot cannot be computed", async () => {
    await seedTrigger("once", {
      config: { cronExpression: "not a cron", timezone: "UTC", isOneOff: true },
    });

    await processDueTriggers();

    expect(firedIds()).toEqual(["once"]);
    expect((await row("once")).enabled).toBe(false);
  });

  it("leaves a recurring Trigger whose next slot cannot be computed unclaimed", async () => {
    await seedTrigger("bad", {
      config: {
        cronExpression: "not a cron",
        timezone: "UTC",
        isOneOff: false,
      },
    });

    await processDueTriggers();

    expect(mockFireTrigger).not.toHaveBeenCalled();
    expect((await row("bad")).nextRunAt).toEqual(minutesAgo(1));
  });
});

describe("recoverStuckTriggers", () => {
  it("leaves a Trigger's schedule alone when it fails an abandoned run", async () => {
    await seedTrigger("crashed", { nextRunAt: null });
    await seedRunning("crashed", minutesAgo(120));

    await recoverStuckTriggers();

    expect((await row("crashed")).nextRunAt).toBeNull();
  });

  it("frees the slot via a stale terminal Session and lets processDueTriggers fire the due Trigger", async () => {
    await seedTrigger("slot", { nextRunAt: minutesAgo(1) });
    // why: a 2-minute run is inside the age grace, so only the stale Session path reclaims it.
    await seedRunning("slot", minutesAgo(2));
    await db.insert(agentSessionTable).values({
      id: "chat-slot",
      workspaceId: "ws-1",
      agentId: "agent-1",
      status: "succeeded",
      triggerRunId: "run-slot",
      runHeartbeatAt: minutesAgo(10),
    });

    // why: before the sweep the running run still holds the per-trigger slot.
    await processDueTriggers();
    expect(firedIds()).toEqual([]);

    await recoverStuckTriggers();
    const [run] = await db
      .select()
      .from(triggerRunTable)
      .where(eq(triggerRunTable.id, "run-slot"));
    expect(run.status).toBe("failed");

    // why: the blocked pass advanced nextRunAt to the next cron slot, so make it due again.
    await db
      .update(triggerTable)
      .set({ nextRunAt: minutesAgo(1) })
      .where(eq(triggerTable.id, "slot"));
    mockFireTrigger.mockClear();

    await processDueTriggers();
    expect(firedIds()).toEqual(["slot"]);
  });
});

describe("retainTriggerRuns delegated Sessions", () => {
  it("deletes the stored files of pruned runs' delegated Sessions and leaves other Sessions' files alone", async () => {
    await seedTrigger("t-retain", { maxRunsToKeep: 1 });
    await db.insert(triggerRunTable).values([
      {
        id: "run-old",
        triggerId: "t-retain",
        status: "success",
        startedAt: minutesAgo(180),
        completedAt: minutesAgo(179),
      },
      {
        id: "run-new",
        triggerId: "t-retain",
        status: "success",
        startedAt: minutesAgo(1),
        completedAt: minutesAgo(1),
      },
    ]);
    await db.insert(agentSessionTable).values([
      {
        id: "run-old",
        workspaceId: "ws-1",
        agentId: "agent-1",
        triggerRunId: "run-old",
        status: "succeeded",
      },
      {
        id: "del-old",
        workspaceId: "ws-1",
        agentId: "agent-1",
        parentAgentSessionId: "run-old",
        status: "succeeded",
      },
      {
        id: "run-new",
        workspaceId: "ws-1",
        agentId: "agent-1",
        triggerRunId: "run-new",
        status: "succeeded",
      },
      {
        id: "other",
        workspaceId: "ws-1",
        agentId: "agent-1",
        status: "succeeded",
      },
    ]);
    const deletePrefix = vi
      .spyOn(getStorage(), "deletePrefix")
      .mockResolvedValue(undefined);

    await retainTriggerRuns("t-retain", 1, {
      orgId: "org-1",
      workspaceId: "ws-1",
    });

    expect(deletePrefix.mock.calls.map(([prefix]) => prefix).sort()).toEqual([
      "org-1/ws-1/del-old/",
      "org-1/ws-1/run-old/",
    ]);
    expect(
      (
        await db
          .select({ id: triggerRunTable.id })
          .from(triggerRunTable)
          .orderBy(triggerRunTable.id)
      ).map(({ id }) => id),
    ).toEqual(["run-new"]);
    deletePrefix.mockRestore();
  });
});

describe("reapFiredOneOffTriggers", () => {
  const daysAgo = (d: number) => minutesAgo(d * 24 * 60);
  const seedFired = async (
    id: string,
    run: Partial<typeof triggerRunTable.$inferInsert> | null,
  ) => {
    await seedTrigger(id, {
      config: { ...hourly, isOneOff: true },
      enabled: false,
      nextRunAt: null,
      firedAt: daysAgo(10),
    });
    if (run) {
      await db.insert(triggerRunTable).values({
        id: `run-${id}`,
        triggerId: id,
        startedAt: daysAgo(10),
        ...run,
      });
    }
  };
  const remaining = async () =>
    (await db.select({ id: triggerTable.id }).from(triggerTable))
      .map((r) => r.id)
      .sort();
  const runs = async () =>
    (await db.select({ id: triggerRunTable.id }).from(triggerRunTable))
      .map((r) => r.id)
      .sort();

  it("deletes a fired One-off 7 days after its run ended, whatever the outcome", async () => {
    await seedFired("ok", { status: "success", completedAt: daysAgo(8) });
    await seedFired("bad", { status: "failed", completedAt: daysAgo(8) });
    await seedFired("recent", { status: "success", completedAt: daysAgo(6) });

    await reapFiredOneOffTriggers();

    expect(await remaining()).toEqual(["recent"]);
  });

  it("deletes the stored files under each reaped run Session's prefix", async () => {
    await seedFired("ok", { status: "success", completedAt: daysAgo(8) });
    const deletePrefix = vi
      .spyOn(getStorage(), "deletePrefix")
      .mockResolvedValue(undefined);

    await reapFiredOneOffTriggers();

    expect(deletePrefix).toHaveBeenCalledWith("org-1/ws-1/run-ok/");
    deletePrefix.mockRestore();
  });

  it("deletes the stored files of reaped runs' delegated Sessions, and nothing else", async () => {
    await seedFired("ok", { status: "success", completedAt: daysAgo(8) });
    await db.insert(agentSessionTable).values([
      {
        id: "run-ok",
        workspaceId: "ws-1",
        agentId: "agent-1",
        triggerRunId: "run-ok",
        status: "succeeded",
      },
      {
        id: "del-ok",
        workspaceId: "ws-1",
        agentId: "agent-1",
        parentAgentSessionId: "run-ok",
        status: "succeeded",
      },
      {
        id: "other",
        workspaceId: "ws-1",
        agentId: "agent-1",
        status: "succeeded",
      },
    ]);
    const deletePrefix = vi
      .spyOn(getStorage(), "deletePrefix")
      .mockResolvedValue(undefined);

    await reapFiredOneOffTriggers();

    expect(deletePrefix.mock.calls.map(([prefix]) => prefix).sort()).toEqual([
      "org-1/ws-1/del-ok/",
      "org-1/ws-1/run-ok/",
    ]);
    deletePrefix.mockRestore();
  });

  it("does not delete another expiring Trigger's delegated files when that Trigger is not deleted", async () => {
    await seedFired("gone", { status: "success", completedAt: daysAgo(8) });
    await seedFired("skip", { status: "success", completedAt: daysAgo(8) });
    await db.insert(agentSessionTable).values([
      {
        id: "run-gone",
        workspaceId: "ws-1",
        agentId: "agent-1",
        triggerRunId: "run-gone",
        status: "succeeded",
      },
      {
        id: "del-gone",
        workspaceId: "ws-1",
        agentId: "agent-1",
        parentAgentSessionId: "run-gone",
        status: "succeeded",
      },
      {
        id: "run-skip",
        workspaceId: "ws-1",
        agentId: "agent-1",
        triggerRunId: "run-skip",
        status: "succeeded",
      },
      {
        id: "del-skip",
        workspaceId: "ws-1",
        agentId: "agent-1",
        parentAgentSessionId: "run-skip",
        status: "succeeded",
      },
    ]);
    const deletePrefix = vi
      .spyOn(getStorage(), "deletePrefix")
      .mockResolvedValue(undefined);
    await pg.exec(`
      CREATE FUNCTION "skip_trigger_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD.id = 'skip' THEN
          RETURN NULL;
        END IF;
        RETURN OLD;
      END $$;
      CREATE TRIGGER "skip_trigger_delete"
        BEFORE DELETE ON "trigger"
        FOR EACH ROW EXECUTE FUNCTION "skip_trigger_delete"();
    `);
    const prefixes: string[] = [];
    try {
      await reapFiredOneOffTriggers();
      prefixes.push(
        ...deletePrefix.mock.calls.map(([prefix]) => prefix).sort(),
      );
    } finally {
      await pg.exec(`
        DROP TRIGGER "skip_trigger_delete" ON "trigger";
        DROP FUNCTION "skip_trigger_delete"();
      `);
      deletePrefix.mockRestore();
    }

    expect(await remaining()).toEqual(["skip"]);
    expect(prefixes).toEqual(["org-1/ws-1/del-gone/", "org-1/ws-1/run-gone/"]);
  });

  it("removes a reaped One-off's runs through the Trigger cascade", async () => {
    await seedFired("cascaded", { status: "success", completedAt: daysAgo(8) });
    expect(await runs()).toEqual(["run-cascaded"]);

    await reapFiredOneOffTriggers();

    expect(await remaining()).toEqual([]);
    expect(await runs()).toEqual([]);
  });

  it("never reaps a fired One-off whose run is still pending or running", async () => {
    await seedFired("pending", { status: "pending" });
    await seedFired("running", { status: "running" });

    await reapFiredOneOffTriggers();

    expect(await remaining()).toEqual(["pending", "running"]);
  });

  it("reaps a fired One-off that never wrote a run, 7 days after it fired", async () => {
    await seedFired("norun", null);

    await reapFiredOneOffTriggers();

    expect(await remaining()).toEqual([]);
  });

  it("leaves unfired One-offs and recurring Triggers alone", async () => {
    await seedTrigger("pending-once", {
      config: { ...hourly, isOneOff: true },
      enabled: false,
    });
    await seedTrigger("recurring", { lastRunAt: daysAgo(30) });

    await reapFiredOneOffTriggers();

    expect(await remaining()).toEqual(["pending-once", "recurring"]);
  });
});
