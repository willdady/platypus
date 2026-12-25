import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { seedA2aWorkspace } from "./a2a.test-fixtures.ts";
import {
  notification as notificationTable,
  outbox as outboxTable,
  trigger as triggerTable,
  triggerRun as triggerRunTable,
  triggerRunEvent as triggerRunEventTable,
  webhook as webhookTable,
} from "../db/schema.ts";
import { mockLogger } from "../test-setup.ts";

const { holder } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

import {
  endTriggerRun,
  failAbandonedTriggerRuns,
  failUnstartedTriggerRun,
} from "./trigger-run-lifecycle.ts";
import { clearOutboxTimers } from "./outbox.ts";

let pg: PGlite;
const db = () => holder.db!;

beforeAll(async () => {
  pg = await migratedPglite();
  await seedA2aWorkspace(pg);
  holder.db = drizzle(pg);
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  clearOutboxTimers();
  await pg.exec(`
    DROP TRIGGER IF EXISTS "fail_notification_insert" ON "notification";
    DROP FUNCTION IF EXISTS "fail_notification_insert"();
    DROP TRIGGER IF EXISTS "fail_one_notification" ON "notification";
    DROP FUNCTION IF EXISTS "fail_one_notification"();
    ALTER TABLE IF EXISTS "workspace_unavailable" RENAME TO "workspace";
    DELETE FROM "outbox";
    DELETE FROM "notification";
    DELETE FROM "trigger_run_event";
    DELETE FROM "trigger_run";
    DELETE FROM "trigger";
    DELETE FROM "webhook";
  `);
  await db()
    .insert(triggerTable)
    .values({
      id: "trigger-1",
      workspaceId: "ws-1",
      agentId: "agent-1",
      type: "event",
      name: "Card triage",
      instruction: "Handle it",
      config: { events: ["card.updated"], filters: undefined },
    });
  await db()
    .insert(webhookTable)
    .values({
      id: "wh-1",
      workspaceId: "ws-1",
      url: "https://example.com/hook",
      signingSecret: "secret",
      enabled: true,
      events: ["trigger_run.failed"],
    });
});

const failNotificationInsert = async () => {
  await pg.exec(`
    CREATE FUNCTION "fail_notification_insert"() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'notification insert failed';
    END;
    $$ LANGUAGE plpgsql;
    CREATE TRIGGER "fail_notification_insert"
      BEFORE INSERT ON "notification"
      FOR EACH ROW EXECUTE FUNCTION "fail_notification_insert"();
  `);
};

const seedRun = (over: Partial<typeof triggerRunTable.$inferInsert> = {}) =>
  db()
    .insert(triggerRunTable)
    .values({
      id: "run-1",
      triggerId: "trigger-1",
      status: "running",
      runClaim: "claim-1",
      startedAt: new Date(),
      ...over,
    });

const runState = async () => {
  const rows = await db().select().from(triggerRunTable);
  return rows[0];
};

const outboxCount = async () => (await db().select().from(outboxTable)).length;
const notificationCount = async () =>
  (await db().select().from(notificationTable)).length;

const end = () =>
  endTriggerRun({
    runId: "run-1",
    status: "failed",
    stats: {},
    error: new Error("boom"),
    eventsTruncated: false,
    failedToolCalls: 0,
    claimToken: "claim-1",
  });

describe("announcing a Trigger run's end isolates a failed announce in a savepoint", () => {
  it("commits the terminal write when the failure Notification insert fails", async () => {
    await seedRun();
    await failNotificationInsert();

    await expect(end()).resolves.toBeUndefined();

    expect(await runState()).toMatchObject({
      status: "failed",
      errorMessage: "boom",
    });
    expect(await runState()).toMatchObject({
      completedAt: expect.any(Date) as unknown,
    });
    expect(await outboxCount()).toBe(0);
    expect(await notificationCount()).toBe(0);
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Failed to announce an ended trigger run",
    );
  });

  it("commits the terminal write when the Trigger lookup fails", async () => {
    await seedRun();
    await pg.exec(`ALTER TABLE "workspace" RENAME TO "workspace_unavailable"`);

    try {
      await expect(end()).resolves.toBeUndefined();

      expect(await runState()).toMatchObject({
        status: "failed",
        errorMessage: "boom",
      });
      expect(await outboxCount()).toBe(0);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({ runId: "run-1" }),
        "Failed to announce an ended trigger run",
      );
    } finally {
      await pg.exec(
        `ALTER TABLE "workspace_unavailable" RENAME TO "workspace"`,
      );
    }
  });

  it("commits the abandoned sweep's terminal write when the announce fails", async () => {
    await seedRun({ startedAt: new Date("2020-01-01T00:00:00Z") });
    await db().insert(triggerRunEventTable).values({
      id: "ev-1",
      runId: "run-1",
      seq: 0,
      type: "text",
      startedAt: Date.now(),
      status: "running",
    });
    await failNotificationInsert();
    const cutoff = new Date("2021-01-01T00:00:00Z");

    await expect(
      failAbandonedTriggerRuns({
        runningCutoff: cutoff,
        pendingCutoff: cutoff,
        agentSessionStaleCutoff: cutoff,
      }),
    ).resolves.toBeUndefined();

    expect(await runState()).toMatchObject({ status: "failed" });
    const events = await db().select().from(triggerRunEventTable);
    expect(events[0]).toMatchObject({ status: "error" });
    expect(await notificationCount()).toBe(0);
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Failed to announce an ended trigger run",
    );
  });

  it("still announces the other abandoned runs when one run's announce fails", async () => {
    await db()
      .insert(triggerTable)
      .values({
        id: "trigger-2",
        workspaceId: "ws-1",
        agentId: "agent-1",
        type: "event",
        name: "Broken",
        instruction: "Handle it",
        config: { events: ["card.updated"], filters: undefined },
      });
    const startedAt = new Date("2020-01-01T00:00:00Z");
    await seedRun({ startedAt });
    await seedRun({ id: "run-2", triggerId: "trigger-2", startedAt });
    await pg.exec(`
      CREATE FUNCTION "fail_one_notification"() RETURNS trigger AS $$
      BEGIN
        IF NEW.title LIKE '%Broken%' THEN
          RAISE EXCEPTION 'notification insert failed';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER "fail_one_notification"
        BEFORE INSERT ON "notification"
        FOR EACH ROW EXECUTE FUNCTION "fail_one_notification"();
    `);
    const cutoff = new Date("2021-01-01T00:00:00Z");

    await failAbandonedTriggerRuns({
      runningCutoff: cutoff,
      pendingCutoff: cutoff,
      agentSessionStaleCutoff: cutoff,
    });

    const notifications = await db().select().from(notificationTable);
    expect(notifications.map((n) => n.title)).toEqual([
      "Trigger run failed: Card triage",
    ]);
    const runs = await db()
      .select()
      .from(triggerRunTable)
      .orderBy(triggerRunTable.id);
    expect(runs.map((run) => [run.id, run.status])).toEqual([
      ["run-1", "failed"],
      ["run-2", "failed"],
    ]);
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-2" }),
      "Failed to announce an ended trigger run",
    );
  });

  it("commits the unstarted-run failure when the announce fails", async () => {
    await seedRun({ status: "pending", runClaim: null });
    await failNotificationInsert();

    await expect(
      failUnstartedTriggerRun("run-1", new Error("Workspace not found")),
    ).resolves.toBeUndefined();

    expect(await runState()).toMatchObject({
      status: "failed",
      errorMessage: "Workspace not found",
    });
    expect(await notificationCount()).toBe(0);
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Failed to announce an ended trigger run",
    );
  });
});
