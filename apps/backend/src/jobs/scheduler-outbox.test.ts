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
import { seedA2aWorkspace } from "../services/a2a.test-fixtures.ts";
import {
  trigger as triggerTable,
  webhook as webhookTable,
} from "../db/schema.ts";
import { cardEvent } from "../test-utils.ts";

const { holder, mockFireTrigger, mockPostWithRetries } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  mockFireTrigger: vi.fn(),
  mockPostWithRetries: vi.fn(),
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));
vi.mock("../services/trigger-firing.ts", () => ({
  fireTrigger: mockFireTrigger,
}));
vi.mock("../db/advisory-lock.ts", () => ({
  ADVISORY_LOCK_IDS: { scheduler: 987654321 },
  withAdvisoryLock: async (
    _pool: unknown,
    _lockId: number,
    fn: () => Promise<void>,
  ) => fn(),
}));
vi.mock("../services/webhook-delivery.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../services/webhook-delivery.ts")>();
  return { ...actual, postWithRetries: mockPostWithRetries };
});

import { startScheduler } from "./scheduler.ts";
import { dispatchWebhookEvent as dispatchWebhookEventInTransaction } from "../services/event-dispatch.ts";
import { clearOutboxTimers } from "../services/outbox.ts";
import { transactionWithFollowUp } from "../db/transaction.ts";

let pg: PGlite;
const db = () => holder.db!;

const dispatchWebhookEvent = (
  orgId: string,
  workspaceId: string,
  payload: Parameters<typeof dispatchWebhookEventInTransaction>[3],
) =>
  transactionWithFollowUp(
    db() as unknown as Parameters<typeof transactionWithFollowUp>[0],
    (tx) => dispatchWebhookEventInTransaction(tx, orgId, workspaceId, payload),
  );

beforeAll(async () => {
  pg = await migratedPglite();
  await seedA2aWorkspace(pg);
  holder.db = drizzle(pg);
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  clearOutboxTimers();
  mockFireTrigger.mockResolvedValue("ran");
  mockPostWithRetries.mockImplementation(() => new Promise(() => {}));
  await pg.exec(`
    DELETE FROM "outbox";
    DELETE FROM "trigger";
    DELETE FROM "webhook";
    DELETE FROM "a2a_push_config";
  `);
  await db()
    .insert(triggerTable)
    .values([
      {
        id: "cron-1",
        workspaceId: "ws-1",
        agentId: "agent-1",
        type: "cron",
        name: "Due cron now",
        instruction: "Do it",
        config: {
          cronExpression: "* * * * *",
          timezone: "UTC",
          isOneOff: false,
        },
        nextRunAt: new Date("2026-08-31T08:58:00.000Z"),
      },
      {
        id: "cron-2",
        workspaceId: "ws-1",
        agentId: "agent-1",
        type: "cron",
        name: "Due cron next tick",
        instruction: "Do it too",
        config: {
          cronExpression: "* * * * *",
          timezone: "UTC",
          isOneOff: false,
        },
        nextRunAt: new Date("2026-08-31T09:00:04.000Z"),
      },
    ]);
  await db()
    .insert(webhookTable)
    .values({
      id: "wh-1",
      workspaceId: "ws-1",
      url: "https://example.com/hook",
      signingSecret: "secret",
      enabled: true,
      events: ["card.created"],
    });
});

afterEach(() => {
  clearOutboxTimers();
  vi.useRealTimers();
});

describe("scheduler outbox sweep", () => {
  it("fires a due cron Trigger even when many due outbox rows hang", async () => {
    for (let i = 0; i < 40; i++) {
      await dispatchWebhookEvent(
        "org-1",
        "ws-1",
        cardEvent("card.created", { id: `c${i}` }),
      );
    }
    clearOutboxTimers();

    vi.useFakeTimers();
    vi.stubEnv("SCHEDULE_SCHEDULER_INTERVAL_MS", "5000");
    vi.setSystemTime(new Date("2026-08-31T08:59:59.000Z"));
    const stop = startScheduler();

    // why: the first tick starts a sweep against rows that never answer; the next tick must still fire
    await vi.advanceTimersByTimeAsync(6_000);

    expect(mockFireTrigger).toHaveBeenCalledWith(
      expect.objectContaining({ id: "cron-1" }),
      { kind: "cron" },
    );
    for (
      let i = 0;
      i < 50 &&
      !mockFireTrigger.mock.calls.some(
        ([trigger]) => (trigger as { id: string }).id === "cron-2",
      );
      i++
    ) {
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(mockFireTrigger).toHaveBeenCalledWith(
      expect.objectContaining({ id: "cron-2" }),
      { kind: "cron" },
    );

    stop();
    vi.unstubAllEnvs();
    await vi.advanceTimersByTimeAsync(16_000);
  });
});
