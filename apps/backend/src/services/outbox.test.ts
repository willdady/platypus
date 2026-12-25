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
  webhook as webhookTable,
} from "../db/schema.ts";
import { mockLogger } from "../test-setup.ts";

const { holder, mockDeliverWebhook } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  mockDeliverWebhook: vi.fn(),
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("./webhook-delivery.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./webhook-delivery.ts")>();
  return { ...actual, deliverWebhook: mockDeliverWebhook };
});

import { dispatchWebhookEvent as dispatchWebhookEventInTransaction } from "./event-dispatch.ts";
import {
  clearOutboxTimers,
  sweepOutbox,
  WEBHOOK_MAX_AGE_MS,
} from "./outbox.ts";
import { endTriggerRun } from "./trigger-run-lifecycle.ts";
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
  mockDeliverWebhook.mockResolvedValue("delivered");
  await pg.exec(`
    DELETE FROM "outbox";
    DELETE FROM "notification";
    DELETE FROM "webhook";
    DELETE FROM "trigger_run";
    DELETE FROM "trigger";
  `);
});

const seedTrigger = () =>
  db()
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

const seedWebhook = () =>
  db()
    .insert(webhookTable)
    .values({
      id: "wh-1",
      workspaceId: "ws-1",
      url: "https://example.com/hook",
      signingSecret: "secret",
      enabled: true,
      events: ["trigger_run.failed", "trigger_run.succeeded"],
    });

describe("durable outbox", () => {
  it("survives a restart at the terminal write and delivers a failed run's event and Notification once", async () => {
    await seedTrigger();
    await seedWebhook();
    await db().insert(triggerRunTable).values({
      id: "run-1",
      triggerId: "trigger-1",
      status: "running",
      runClaim: "claim-1",
    });

    await endTriggerRun({
      runId: "run-1",
      status: "failed",
      stats: {},
      error: new Error("boom"),
      eventsTruncated: false,
      failedToolCalls: 0,
      claimToken: "claim-1",
    });
    // why: simulate the process dying between the terminal commit and delivery
    clearOutboxTimers();

    const notifications = await db().select().from(notificationTable);
    expect(notifications).toEqual([
      expect.objectContaining({
        workspaceId: "ws-1",
        title: "Trigger run failed: Card triage",
        body: "boom",
        sourceTriggerRunId: "run-1",
      }),
    ]);
    const queued = await db().select().from(outboxTable);
    expect(queued).toEqual([
      expect.objectContaining({
        kind: "webhook",
        status: "pending",
      }),
    ]);
    expect(mockDeliverWebhook).not.toHaveBeenCalled();

    const recovery = new Date(Date.now() + 1_000);
    await sweepOutbox(recovery);
    await sweepOutbox(new Date(recovery.getTime() + 1_000));

    expect(mockDeliverWebhook).toHaveBeenCalledTimes(1);
    const body = JSON.parse(mockDeliverWebhook.mock.calls[0][1] as string) as {
      event: string;
      data: { runId: string; status: string };
    };
    expect(body.event).toBe("trigger_run.failed");
    expect(body.data).toMatchObject({ runId: "run-1", status: "failed" });
    expect(await db().select().from(outboxTable)).toHaveLength(0);
  });

  it("delivers the same row once when two sweeps run concurrently", async () => {
    await seedWebhook();
    await dispatchWebhookEvent("org-1", "ws-1", {
      event: "trigger_run.succeeded",
      data: {
        runId: "run-1",
        status: "success",
        startedAt: new Date(),
        completedAt: new Date(),
        errorMessage: null,
        triggerId: "trigger-1",
        triggerName: "Card triage",
        triggerType: "event",
        agentId: "agent-1",
        eventType: null,
        entityId: null,
        unloadedToolSets: [],
        failedToolCalls: 0,
      },
    });
    clearOutboxTimers();

    const now = new Date(Date.now() + 1_000);
    await Promise.all([sweepOutbox(now), sweepOutbox(now)]);

    expect(mockDeliverWebhook).toHaveBeenCalledTimes(1);
  });

  it("drops a failing Webhook after its 24-hour maximum age and never posts again", async () => {
    await seedWebhook();
    mockDeliverWebhook.mockResolvedValue("refused");
    await dispatchWebhookEvent("org-1", "ws-1", {
      event: "trigger_run.succeeded",
      data: {
        runId: "run-1",
        status: "success",
        startedAt: new Date(),
        completedAt: new Date(),
        errorMessage: null,
        triggerId: "trigger-1",
        triggerName: "Card triage",
        triggerType: "event",
        agentId: "agent-1",
        eventType: null,
        entityId: null,
        unloadedToolSets: [],
        failedToolCalls: 0,
      },
    });
    clearOutboxTimers();
    const t0 = new Date(Date.now() + 1_000);
    await sweepOutbox(t0);
    expect(mockDeliverWebhook).toHaveBeenCalledTimes(1);
    expect((await db().select().from(outboxTable))[0].status).toBe("pending");

    const expiresAt = new Date(t0.getTime() + WEBHOOK_MAX_AGE_MS);
    await pg.exec(
      `UPDATE "outbox" SET "expires_at" = '${expiresAt.toISOString()}', "available_at" = '${t0.toISOString()}'`,
    );
    await sweepOutbox(expiresAt);
    await sweepOutbox(new Date(expiresAt.getTime() + 60_000));

    expect(mockDeliverWebhook).toHaveBeenCalledTimes(1);
    expect(await db().select().from(outboxTable)).toHaveLength(0);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "webhook", reason: "expired" }),
      "Dropped an expired outbox row",
    );
  });

  it("removes a Workspace's outbox rows when the Workspace is deleted", async () => {
    await pg.exec(
      `INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name") VALUES ('ws-del', 'org-1', 'u1', 'Delete me')`,
    );
    await db()
      .insert(outboxTable)
      .values({
        id: "row-del",
        kind: "event_trigger",
        key: "trigger-del:card-del",
        workspaceId: "ws-del",
        payload: {},
        availableAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      });

    await pg.exec(`DELETE FROM "workspace" WHERE "id" = 'ws-del'`);

    expect(await db().select().from(outboxTable)).toHaveLength(0);
  });
});
