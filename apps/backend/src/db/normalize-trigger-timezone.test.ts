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
import { migratedPglite } from "./migrated-pglite.test-fixtures.ts";
import { seedA2aWorkspace } from "../services/a2a.test-fixtures.ts";
import { trigger as triggerTable } from "./schema.ts";
import { callTool } from "../test-utils.ts";

// why: not UTC, so the test shows the host's zone is kept rather than assumed
const HOST_ZONE = "Australia/Sydney";
const NOW = new Date("2026-08-30T12:00:30.000Z");
const LEGACY_NEXT_RUN = new Date("2026-08-30T12:00:00.000Z");
const VALID_NEXT_RUN = new Date("2026-08-30T13:00:00.000Z");

const { holder, mockFireTrigger } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  mockFireTrigger: vi.fn(),
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("../services/trigger-firing.ts", () => ({
  fireTrigger: mockFireTrigger,
}));

const { processDueTriggers } = await import("../jobs/scheduler.ts");
const { normalizeEmptyTriggerTimezones } =
  await import("./normalize-trigger-timezone.ts");
const { createTriggerTools } = await import("../tools/trigger.ts");

type Db = ReturnType<typeof drizzle>;
let pg: PGlite;
let db: Db;
let tools: ReturnType<typeof createTriggerTools>;

const rowById = async (id: string) => {
  const [row] = await db
    .select()
    .from(triggerTable)
    .where(eq(triggerTable.id, id));
  return row;
};

beforeAll(async () => {
  pg = await migratedPglite();
  await seedA2aWorkspace(pg);
  await pg.query(
    `INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config", "next_run_at")
       VALUES
         ('legacy', 'ws-1', 'agent-1', 'cron', 'Legacy', 'Do it',
          '{"cronExpression":"0 * * * *","timezone":"","isOneOff":false}', $1),
         ('valid', 'ws-1', 'agent-1', 'cron', 'Valid', 'Do it',
          '{"cronExpression":"0 9 * * *","timezone":"America/New_York","isOneOff":false}', $2),
         ('event', 'ws-1', 'agent-1', 'event', 'Event', 'Do it',
          '{"events":["card.created"],"timezone":""}', NULL)`,
    [LEGACY_NEXT_RUN, VALID_NEXT_RUN],
  );
  db = drizzle(pg);
  holder.db = db;
  expect(await normalizeEmptyTriggerTimezones(db, HOST_ZONE)).toBe(1);
  tools = createTriggerTools(
    "ws-1",
    "org-1",
    "http://localhost:3000",
    "UTC",
    "u1",
  );
}, 60_000);

afterAll(() => pg.close());

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mockFireTrigger.mockResolvedValue("ran");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("normalizeEmptyTriggerTimezones", () => {
  it("gives an empty cron timezone the host's zone and leaves its next run alone", async () => {
    const legacy = await rowById("legacy");

    expect(legacy.config).toEqual({
      cronExpression: "0 * * * *",
      timezone: HOST_ZONE,
      isOneOff: false,
    });
    expect(legacy.nextRunAt).toEqual(LEGACY_NEXT_RUN);
  });

  it("leaves a valid cron timezone and non-cron Triggers untouched", async () => {
    const valid = await rowById("valid");
    const event = await rowById("event");

    expect(valid.config).toEqual({
      cronExpression: "0 9 * * *",
      timezone: "America/New_York",
      isOneOff: false,
    });
    expect(valid.nextRunAt).toEqual(VALID_NEXT_RUN);
    expect(event.config).toEqual({ events: ["card.created"], timezone: "" });
    expect(event.nextRunAt).toBeNull();
  });

  it("is idempotent when run a second time", async () => {
    const before = await rowById("legacy");
    expect(await normalizeEmptyTriggerTimezones(db, "UTC")).toBe(0);
    expect(await rowById("legacy")).toEqual(before);
  });
});

describe("a normalised empty-timezone cron Trigger", () => {
  it("is scheduled", async () => {
    await processDueTriggers();

    expect(mockFireTrigger).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "legacy",
        config: expect.objectContaining({ timezone: HOST_ZONE }) as unknown,
      }),
      { kind: "cron" },
    );
    expect((await rowById("legacy")).nextRunAt).toEqual(
      new Date("2026-08-30T13:00:00.000Z"),
    );
  });

  it("is listed through the Trigger tools", async () => {
    const listed = (await callTool(tools.listTriggers, {
      enabledOnly: false,
    })) as { count: number; triggers: { id: string }[] };

    expect(listed.count).toBe(3);
    expect(listed.triggers.map((t) => t.id).sort()).toEqual([
      "event",
      "legacy",
      "valid",
    ]);
  });

  it("is updatable through the Trigger tools", async () => {
    const updated = (await callTool(tools.updateTrigger, {
      triggerId: "legacy",
      label: "Legacy",
      type: "cron",
      name: "Renamed",
    })) as {
      success: boolean;
      trigger: { id: string; name: string; config: { timezone: string } };
    };

    expect(updated).toMatchObject({
      success: true,
      trigger: {
        id: "legacy",
        name: "Renamed",
        config: { timezone: HOST_ZONE },
      },
    });
    expect((await rowById("legacy")).name).toBe("Renamed");
  });
});
