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
import { eq } from "drizzle-orm";
import type {
  EventTriggerEventPayload,
  WebhookEventData,
} from "@platypus/schemas";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { seedA2aWorkspace } from "./a2a.test-fixtures.ts";
import {
  outbox as outboxTable,
  trigger as triggerTable,
  webhook as webhookTable,
} from "../db/schema.ts";
import { cardEvent, notificationEvent } from "../test-utils.ts";
import { mockLogger } from "../test-setup.ts";

const { holder, mockFireTrigger, mockDeliverWebhook } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  mockFireTrigger: vi.fn(),
  mockDeliverWebhook: vi.fn(),
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("./trigger-firing.ts", () => ({
  fireTrigger: mockFireTrigger,
}));

vi.mock("./webhook-delivery.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./webhook-delivery.ts")>();
  return { ...actual, deliverWebhook: mockDeliverWebhook };
});

import {
  dispatchEvent as dispatchEventInTransaction,
  dispatchWebhookEvent as dispatchWebhookEventInTransaction,
} from "./event-dispatch.ts";
import { withCausation, withOriginatingTrigger } from "../event-causation.ts";
import { clearPendingTriggers, DEBOUNCE_MS } from "./event-trigger-debounce.ts";
import { clearOutboxTimers, sweepOutbox } from "./outbox.ts";
import { transactionWithFollowUp, type FollowUpTx } from "../db/transaction.ts";

let pg: PGlite;
const db = () => holder.db!;

const withFollowUp = <T>(work: (tx: FollowUpTx) => Promise<T>) =>
  transactionWithFollowUp(
    db() as unknown as Parameters<typeof transactionWithFollowUp>[0],
    work,
  );

const dispatchEvent = (
  orgId: string,
  workspaceId: string,
  payload: EventTriggerEventPayload,
) =>
  withFollowUp((tx) =>
    dispatchEventInTransaction(tx, orgId, workspaceId, payload),
  );

const dispatchWebhookEvent = (
  orgId: string,
  workspaceId: string,
  payload: Parameters<typeof dispatchWebhookEventInTransaction>[3],
) =>
  withFollowUp((tx) =>
    dispatchWebhookEventInTransaction(tx, orgId, workspaceId, payload),
  );

const decisionLines = (): Record<string, unknown>[] =>
  mockLogger.info.mock.calls
    .filter((call) => call[1] === "Event trigger dispatch decision")
    .map((call) => call[0] as Record<string, unknown>);

const deletedEvent = (cardId: string): EventTriggerEventPayload => ({
  event: "card.deleted",
  data: { cardId, boardId: "board-1", columnId: "col-1" },
});

const readEvent = (
  data: WebhookEventData<"notification.read">,
): EventTriggerEventPayload => ({ event: "notification.read", data });

const makeWebhook = (
  overrides: Partial<typeof webhookTable.$inferInsert> = {},
): typeof webhookTable.$inferInsert => ({
  id: "wh-1",
  workspaceId: "ws-1",
  url: "https://example.com/hook",
  enabled: true,
  events: ["card.created", "card.updated"],
  signingSecret: "secret",
  headers: null,
  ...overrides,
});

const makeEventTrigger = (
  overrides: Partial<typeof triggerTable.$inferInsert> = {},
): typeof triggerTable.$inferInsert => ({
  id: "trigger-1",
  workspaceId: "ws-1",
  agentId: "agent-1",
  type: "event",
  name: "Test Event Trigger",
  instruction: "Handle the event",
  enabled: true,
  maxRunsToKeep: 10,
  search: false,
  includeMemories: false,
  extractMemories: false,
  config: {
    events: ["card.created", "card.updated"],
    filters: undefined,
  },
  ...overrides,
});

const seedTrigger = async (
  over: Partial<typeof triggerTable.$inferInsert> = {},
) => {
  await db().insert(triggerTable).values(makeEventTrigger(over));
};

const seedWebhook = async (
  over: Partial<typeof webhookTable.$inferInsert> = {},
) => {
  await db().insert(webhookTable).values(makeWebhook(over));
};

const sweepDue = async (afterWindow = true) => {
  clearPendingTriggers();
  await sweepOutbox(
    new Date(Date.now() + (afterWindow ? DEBOUNCE_MS + 1_000 : 1_000)),
  );
};

const outboxRows = () => db().select().from(outboxTable);

beforeAll(async () => {
  pg = await migratedPglite();
  await seedA2aWorkspace(pg);
  await pg.exec(`
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-2', 'ws-1', 'p1', 'Other', 'Other agent', 'm');
  `);
  holder.db = drizzle(pg);
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  clearPendingTriggers();
  clearOutboxTimers();
  mockFireTrigger.mockResolvedValue("ran");
  mockDeliverWebhook.mockResolvedValue("delivered");
  await pg.exec(`
    DELETE FROM "outbox";
    DELETE FROM "webhook";
    DELETE FROM "trigger";
  `);
});

describe("event-dispatch", () => {
  describe("dispatchEvent", () => {
    it("queues a matching Webhook event and delivers it", async () => {
      await seedWebhook();
      const created = cardEvent("card.created", { id: "c1" });
      await dispatchEvent("org-1", "ws-1", created);
      clearPendingTriggers();

      expect(await outboxRows()).toHaveLength(1);
      await sweepOutbox(new Date());

      expect(mockDeliverWebhook).toHaveBeenCalledWith(
        "https://example.com/hook",
        expect.stringContaining("card.created"),
        "secret",
        expect.any(String),
        null,
      );
      const body = JSON.parse(
        mockDeliverWebhook.mock.calls[0][1] as string,
      ) as Record<string, unknown>;
      expect(body).toMatchObject({
        event: "card.created",
        orgId: "org-1",
        workspaceId: "ws-1",
        data: JSON.parse(JSON.stringify(created.data)) as unknown,
      });
    });

    it("skips disabled webhooks and webhooks not subscribed to the event", async () => {
      await seedWebhook({ id: "wh-off", enabled: false });
      await seedWebhook({
        id: "wh-other",
        url: "https://other.com/hook",
        events: ["card.deleted"],
      });

      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.created", { id: "c1" }),
      );
      await sweepOutbox(new Date());

      expect(await outboxRows()).toHaveLength(0);
      expect(mockDeliverWebhook).not.toHaveBeenCalled();
    });

    it("queues a matching event trigger and fires it after the window", async () => {
      await seedTrigger();

      const created = cardEvent("card.created", { id: "c1" });
      await dispatchEvent("org-1", "ws-1", created);
      expect(mockFireTrigger).not.toHaveBeenCalled();
      expect(decisionLines().map((line) => line.decision)).toEqual(["queued"]);

      await sweepDue();

      expect(mockFireTrigger).toHaveBeenCalledWith(
        expect.objectContaining({ id: "trigger-1", enabled: true }),
        {
          kind: "event",
          payload: expect.objectContaining({
            event: "card.created",
          }) as unknown,
          entityId: "c1",
        },
      );
      expect(decisionLines().map((line) => line.decision)).toEqual([
        "queued",
        "fired",
      ]);
    });

    it("does not fire a trigger disabled during the debounce window", async () => {
      await seedTrigger();
      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.created", { id: "c1" }),
      );
      await db()
        .update(triggerTable)
        .set({ enabled: false })
        .where(eq(triggerTable.id, "trigger-1"));

      await sweepDue();

      expect(mockFireTrigger).not.toHaveBeenCalled();
      expect(decisionLines().map((line) => line.decision)).toEqual([
        "queued",
        "skipped_inactive",
      ]);
    });

    it("does not fire a trigger deleted during the debounce window", async () => {
      await seedTrigger();
      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.created", { id: "c1" }),
      );
      await db().delete(triggerTable).where(eq(triggerTable.id, "trigger-1"));

      await sweepDue();

      expect(mockFireTrigger).not.toHaveBeenCalled();
      expect(decisionLines().map((line) => line.decision)).toEqual([
        "queued",
        "skipped_inactive",
      ]);
    });

    it("should skip triggers not subscribed to the event", async () => {
      await seedTrigger({ config: { events: ["card.deleted"] } });

      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.created", { id: "c1" }),
      );
      await sweepDue();

      expect(mockFireTrigger).not.toHaveBeenCalled();
    });

    it("should filter triggers by boardId when filter is set", async () => {
      await seedTrigger({
        config: {
          events: ["card.created"],
          filters: { boardId: "board-1" },
        },
      });

      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.created", { id: "c1", boardId: "board-2" }),
      );
      await sweepDue();

      expect(mockFireTrigger).not.toHaveBeenCalled();
    });

    it("should execute trigger when boardId filter matches", async () => {
      await seedTrigger({
        config: {
          events: ["card.created"],
          filters: { boardId: "board-1" },
        },
      });

      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.created", { id: "c1", boardId: "board-1" }),
      );
      await sweepDue();

      expect(mockFireTrigger).toHaveBeenCalled();
    });

    it("should filter triggers by columnId when filter is set", async () => {
      await seedTrigger({
        config: {
          events: ["card.created"],
          filters: { columnId: "col-1" },
        },
      });

      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.created", { id: "c1", columnId: "col-2" }),
      );
      await sweepDue();

      expect(mockFireTrigger).not.toHaveBeenCalled();
    });

    it("should filter triggers by changedFields when the filter set does not intersect", async () => {
      await seedTrigger({
        config: {
          events: ["card.updated"],
          filters: { changedFields: ["assignees"] },
        },
      });

      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.updated", { id: "c1", changedFields: ["body"] }),
      );
      await sweepDue();

      expect(mockFireTrigger).not.toHaveBeenCalled();
    });

    it("should execute the trigger when the changedFields filter intersects the event", async () => {
      await seedTrigger({
        config: {
          events: ["card.updated"],
          filters: { changedFields: ["assignees"] },
        },
      });

      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.updated", {
          id: "c1",
          changedFields: ["assignees", "body"],
        }),
      );
      await sweepDue();

      expect(mockFireTrigger).toHaveBeenCalled();
    });

    it("should ignore the changedFields filter for an event other than card.updated", async () => {
      await seedTrigger({
        config: {
          events: ["card.moved", "card.updated"],
          filters: { changedFields: ["assignees"] },
        },
      });

      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.moved", { id: "c1", previousColumnId: "col-1" }),
      );
      await sweepDue();

      expect(mockFireTrigger).toHaveBeenCalled();
    });

    it("should compose the changedFields filter with the boardId filter", async () => {
      await seedTrigger({
        config: {
          events: ["card.updated"],
          filters: { boardId: "board-1", changedFields: ["assignees"] },
        },
      });

      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.updated", {
          id: "c1",
          boardId: "board-2",
          changedFields: ["assignees"],
        }),
      );
      await sweepDue();

      expect(mockFireTrigger).not.toHaveBeenCalled();
    });

    it("should fire card.moved for a column filter matching the destination column", async () => {
      await seedTrigger({
        config: {
          events: ["card.moved"],
          filters: { columnId: "col-dest" },
        },
      });

      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.moved", {
          id: "c1",
          columnId: "col-dest",
          previousColumnId: "col-source",
        }),
      );
      await sweepDue();

      expect(mockFireTrigger).toHaveBeenCalled();
    });

    it("should not fire card.moved for a column filter matching only the source column", async () => {
      await seedTrigger({
        config: {
          events: ["card.moved"],
          filters: { columnId: "col-source" },
        },
      });

      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.moved", {
          id: "c1",
          columnId: "col-dest",
          previousColumnId: "col-source",
        }),
      );
      await sweepDue();

      expect(mockFireTrigger).not.toHaveBeenCalled();
    });

    it("should skip a card.moved trigger when its own agent caused the event", async () => {
      await seedTrigger({
        agentId: "agent-1",
        config: { events: ["card.moved"], filters: undefined },
      });

      await withCausation(["agent-1"], () =>
        dispatchEvent(
          "org-1",
          "ws-1",
          cardEvent("card.moved", {
            id: "c1",
            columnId: "col-dest",
            previousColumnId: "col-source",
          }),
        ),
      );
      await sweepDue();

      expect(mockFireTrigger).not.toHaveBeenCalled();
      expect(decisionLines().map((line) => line.decision)).toEqual([
        "skipped_self_actor",
      ]);
    });

    it("should reach the debounce path for card.moved, coalescing rapid duplicates", async () => {
      await seedTrigger({
        config: { events: ["card.moved"], filters: undefined },
      });
      const moved = cardEvent("card.moved", {
        id: "c1",
        columnId: "col-dest",
        previousColumnId: "col-source",
      });

      await dispatchEvent("org-1", "ws-1", moved);
      await dispatchEvent("org-1", "ws-1", moved);
      await sweepDue();

      expect(mockFireTrigger).toHaveBeenCalledTimes(1);
    });

    it("should not coalesce card.deleted events for two different cards", async () => {
      await seedTrigger({ config: { events: ["card.deleted"] } });
      await dispatchEvent("org-1", "ws-1", deletedEvent("c1"));
      await dispatchEvent("org-1", "ws-1", deletedEvent("c2"));
      await sweepDue();
      expect(mockFireTrigger).toHaveBeenCalledTimes(2);
    });

    it("should still coalesce repeated card.deleted events for the same card", async () => {
      await seedTrigger({ config: { events: ["card.deleted"] } });
      await dispatchEvent("org-1", "ws-1", deletedEvent("c1"));
      await dispatchEvent("org-1", "ws-1", deletedEvent("c1"));
      await sweepDue();
      expect(mockFireTrigger).toHaveBeenCalledTimes(1);
    });

    it("should not coalesce notification.dismissed events for two different notifications", async () => {
      await seedTrigger({ config: { events: ["notification.dismissed"] } });
      await dispatchEvent("org-1", "ws-1", {
        event: "notification.dismissed",
        data: { notificationId: "n-1" },
      });
      await dispatchEvent("org-1", "ws-1", {
        event: "notification.dismissed",
        data: { notificationId: "n-2" },
      });
      await sweepDue();
      expect(mockFireTrigger).toHaveBeenCalledTimes(2);
    });

    it("should not coalesce single notification.read events for two different notifications", async () => {
      await seedTrigger({ config: { events: ["notification.read"] } });
      await dispatchEvent(
        "org-1",
        "ws-1",
        readEvent({ notificationId: "n-1", userId: "user-1" }),
      );
      await dispatchEvent(
        "org-1",
        "ws-1",
        readEvent({ notificationId: "n-2", userId: "user-1" }),
      );
      await sweepDue();
      expect(mockFireTrigger).toHaveBeenCalledTimes(2);
    });

    it("should coalesce bulk notification.read events, which name no single entity", async () => {
      await seedTrigger({ config: { events: ["notification.read"] } });
      await dispatchEvent(
        "org-1",
        "ws-1",
        readEvent({
          notificationIds: ["n-1", "n-2"],
          userId: "user-1",
          bulk: true,
        }),
      );
      await dispatchEvent(
        "org-1",
        "ws-1",
        readEvent({
          notificationIds: ["n-3"],
          userId: "user-1",
          bulk: true,
        }),
      );
      await sweepDue();
      expect(mockFireTrigger).toHaveBeenCalledTimes(1);
    });

    it("should coalesce two edits of the same card", async () => {
      await seedTrigger({ config: { events: ["card.updated"] } });
      const first = cardEvent("card.updated", { id: "c1", title: "first" });
      const second = cardEvent("card.updated", { id: "c1", title: "second" });
      await dispatchEvent("org-1", "ws-1", first);
      await dispatchEvent("org-1", "ws-1", second);
      await sweepDue();
      expect(mockFireTrigger).toHaveBeenCalledTimes(1);
      const cause = mockFireTrigger.mock.calls[0][1] as {
        payload: { data: { title: string } };
      };
      expect(cause.payload.data.title).toBe("second");
    });

    it("names the event's single entity, which the run-rate breaker counts by", async () => {
      await seedTrigger({ config: { events: ["card.deleted"] } });
      const deleted = deletedEvent("c1");
      await dispatchEvent("org-1", "ws-1", deleted);
      await sweepDue();

      expect(mockFireTrigger).toHaveBeenCalledWith(
        expect.objectContaining({ id: "trigger-1" }),
        { kind: "event", payload: deleted, entityId: "c1" },
      );
    });

    it("names no entity for an event that names a set", async () => {
      await seedTrigger({ config: { events: ["notification.read"] } });
      const bulk = readEvent({
        notificationIds: ["n-1", "n-2"],
        userId: "user-1",
        bulk: true,
      });
      await dispatchEvent("org-1", "ws-1", bulk);
      await sweepDue();

      expect(mockFireTrigger).toHaveBeenCalledWith(
        expect.objectContaining({ id: "trigger-1" }),
        {
          kind: "event",
          payload: expect.objectContaining({
            event: "notification.read",
          }) as unknown,
          entityId: undefined,
        },
      );
    });

    it("fires only once the debounce window closes", async () => {
      await seedTrigger();
      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.created", { id: "c1" }),
      );
      await sweepDue(false);
      expect(mockFireTrigger).not.toHaveBeenCalled();

      await sweepDue(true);
      expect(mockFireTrigger).toHaveBeenCalledTimes(1);
    });

    it("records a firing the breaker dropped as suppressed", async () => {
      await seedTrigger({ id: "trigger-1" });
      mockFireTrigger.mockResolvedValue("suppressed");
      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.updated", { id: "c1" }),
      );
      await sweepDue();
      await vi.waitFor(() =>
        expect(decisionLines().map((line) => line.decision)).toEqual([
          "queued",
          "fired",
          "suppressed",
        ]),
      );
    });

    it("should handle multiple webhooks and triggers", async () => {
      await seedWebhook({ id: "wh-1" });
      await seedWebhook({
        id: "wh-2",
        url: "https://other.com/hook",
      });
      await seedTrigger({
        id: "trigger-1",
        config: { events: ["card.created"], filters: undefined },
      });
      await seedTrigger({
        id: "trigger-2",
        config: { events: ["card.created"], filters: undefined },
      });

      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.created", { id: "c1" }),
      );
      await sweepDue();

      expect(mockDeliverWebhook).toHaveBeenCalledTimes(2);
      expect(mockFireTrigger).toHaveBeenCalledTimes(2);
    });

    it("skips a malformed trigger row without abandoning the others", async () => {
      await seedTrigger({
        id: "trigger-bad",
        config: {} as (typeof triggerTable.$inferInsert)["config"],
      });
      await seedTrigger({ id: "trigger-good" });

      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.created", { id: "c1" }),
      );
      await sweepDue();

      expect(mockFireTrigger).toHaveBeenCalledTimes(1);
      expect(mockFireTrigger).toHaveBeenCalledWith(
        expect.objectContaining({ id: "trigger-good" }),
        expect.anything(),
      );
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({ triggerId: "trigger-bad" }),
        "Skipped a malformed event trigger",
      );
    });

    describe("dispatch decisions are logged", () => {
      it("records the queued and fired decisions with the causal chain and the trigger's agent", async () => {
        await seedTrigger({ id: "trigger-1", agentId: "agent-2" });

        await withCausation(["agent-1"], () =>
          dispatchEvent(
            "org-1",
            "ws-1",
            cardEvent("card.updated", { id: "c1" }),
          ),
        );
        await sweepDue();

        expect(decisionLines()).toEqual([
          expect.objectContaining({
            event: "card.updated",
            workspaceId: "ws-1",
            triggerId: "trigger-1",
            triggerAgentId: "agent-2",
            causingAgents: ["agent-1"],
            originatingTriggerId: undefined,
            decision: "queued",
          }),
          expect.objectContaining({
            event: "card.updated",
            workspaceId: "ws-1",
            triggerId: "trigger-1",
            triggerAgentId: "agent-2",
            causingAgents: ["agent-1"],
            originatingTriggerId: undefined,
            decision: "fired",
          }),
        ]);
      });

      it("records a second event of the same window as queued", async () => {
        await seedTrigger({ id: "trigger-1" });
        await dispatchEvent(
          "org-1",
          "ws-1",
          cardEvent("card.updated", { id: "c1" }),
        );
        await dispatchEvent(
          "org-1",
          "ws-1",
          cardEvent("card.updated", { id: "c1" }),
        );
        await sweepDue();

        expect(mockFireTrigger).toHaveBeenCalledTimes(1);
        expect(decisionLines().map((line) => line.decision)).toEqual([
          "queued",
          "queued",
          "fired",
        ]);
      });

      it("names the Trigger whose run caused the event", async () => {
        await seedTrigger({ id: "trigger-2", agentId: "agent-2" });

        await withOriginatingTrigger("trigger-1", () =>
          withCausation(["agent-1"], () =>
            dispatchEvent(
              "org-1",
              "ws-1",
              cardEvent("card.updated", { id: "c1" }),
            ),
          ),
        );
        await sweepDue();

        expect(
          decisionLines().find((line) => line.decision === "fired"),
        ).toMatchObject({
          triggerId: "trigger-2",
          originatingTriggerId: "trigger-1",
        });
      });

      it("logs identifiers only — never the event payload's user content", async () => {
        await seedTrigger({ id: "trigger-1" });
        await dispatchEvent(
          "org-1",
          "ws-1",
          cardEvent("card.updated", {
            id: "c1",
            title: "Board the quarterly acquisition",
            body: "Confidential body text",
          }),
        );
        await sweepDue();

        const logged = JSON.stringify(mockLogger.info.mock.calls);
        expect(logged).not.toContain("Board the quarterly acquisition");
        expect(logged).not.toContain("Confidential body text");
      });

      it("records no decision for a filtered-out trigger, even when its own agent caused the event", async () => {
        await seedTrigger({
          id: "trigger-1",
          agentId: "agent-1",
          config: {
            events: ["card.updated"],
            filters: { boardId: "board-1" },
          },
        });

        await withCausation(["agent-1"], () =>
          dispatchEvent(
            "org-1",
            "ws-1",
            cardEvent("card.updated", { id: "c1", boardId: "board-2" }),
          ),
        );
        await sweepDue();

        expect(mockFireTrigger).not.toHaveBeenCalled();
        expect(decisionLines()).toEqual([]);
      });

      it("records no decision for a trigger an event filter ruled out", async () => {
        await seedTrigger({
          id: "trigger-1",
          config: {
            events: ["card.updated"],
            filters: { boardId: "board-1" },
          },
        });

        await dispatchEvent(
          "org-1",
          "ws-1",
          cardEvent("card.updated", { id: "c1", boardId: "board-2" }),
        );
        await sweepDue();

        expect(decisionLines()).toEqual([]);
      });
    });

    it("should skip a trigger when its own agent caused the event", async () => {
      await seedTrigger({ agentId: "agent-1" });
      await withCausation(["agent-1"], () =>
        dispatchEvent("org-1", "ws-1", cardEvent("card.updated", { id: "c1" })),
      );
      await sweepDue();
      expect(mockFireTrigger).not.toHaveBeenCalled();
    });

    it("should skip a trigger when a sub-agent of its own agent caused the event (depth 1)", async () => {
      await seedTrigger({ agentId: "agent-1" });
      await withCausation(["agent-1", "sub-1"], () =>
        dispatchEvent("org-1", "ws-1", cardEvent("card.updated", { id: "c1" })),
      );
      await sweepDue();
      expect(mockFireTrigger).not.toHaveBeenCalled();
    });

    it("should skip a trigger when a sub-agent of its own agent caused the event (depth 2+)", async () => {
      await seedTrigger({ agentId: "agent-1" });
      await withCausation(["agent-1", "sub-1", "sub-2"], () =>
        dispatchEvent("org-1", "ws-1", cardEvent("card.updated", { id: "c1" })),
      );
      await sweepDue();
      expect(mockFireTrigger).not.toHaveBeenCalled();
    });

    it("should fire on a human event even when the trigger's agent previously touched the card", async () => {
      await seedTrigger({ agentId: "agent-1" });
      await dispatchEvent(
        "org-1",
        "ws-1",
        cardEvent("card.updated", {
          id: "c1",
          lastEditedByAgentId: "agent-1",
        }),
      );
      await sweepDue();
      expect(mockFireTrigger).toHaveBeenCalled();
    });

    it("should fire when a different agent caused the event", async () => {
      await seedTrigger({ agentId: "agent-1" });
      await withCausation(["agent-2"], () =>
        dispatchEvent("org-1", "ws-1", cardEvent("card.updated", { id: "c1" })),
      );
      await sweepDue();
      expect(mockFireTrigger).toHaveBeenCalled();
    });

    it("should not fire a trigger on its own agent's notification writes", async () => {
      await seedTrigger({
        agentId: "agent-1",
        config: {
          events: ["notification.created", "notification.updated"],
          filters: undefined,
        },
      });

      for (const payload of [
        notificationEvent("notification.created"),
        notificationEvent("notification.updated"),
      ]) {
        await withCausation(["agent-1"], () =>
          dispatchEvent("org-1", "ws-1", payload),
        );
        await sweepDue();
        expect(mockFireTrigger).not.toHaveBeenCalled();
      }
    });

    it("should not fire a trigger on its own agent's notification writes under delegation", async () => {
      await seedTrigger({
        agentId: "agent-1",
        config: { events: ["notification.created"], filters: undefined },
      });
      await withCausation(["agent-1", "sub-1"], () =>
        dispatchEvent(
          "org-1",
          "ws-1",
          notificationEvent("notification.created"),
        ),
      );
      await sweepDue();
      expect(mockFireTrigger).not.toHaveBeenCalled();
    });

    it("suppresses only the trigger whose agent caused the event, running the rest", async () => {
      await seedTrigger({
        id: "trigger-1",
        agentId: "agent-1",
        config: { events: ["card.updated"], filters: undefined },
      });
      await seedTrigger({
        id: "trigger-2",
        agentId: "agent-2",
        config: { events: ["card.updated"], filters: undefined },
      });
      await seedWebhook();

      await withCausation(["agent-1"], () =>
        dispatchEvent("org-1", "ws-1", cardEvent("card.updated", { id: "c1" })),
      );
      await sweepDue();

      expect(mockFireTrigger).toHaveBeenCalledTimes(1);
      expect(mockFireTrigger).toHaveBeenCalledWith(
        expect.objectContaining({ id: "trigger-2" }),
        expect.anything(),
      );
      expect(mockDeliverWebhook).toHaveBeenCalledTimes(1);
      expect(decisionLines().map((line) => line.decision)).toEqual([
        "skipped_self_actor",
        "queued",
        "fired",
      ]);
    });

    it("writes a webhook outbox row in the same transaction as the caller's work", async () => {
      await seedWebhook();
      let wrote = false;
      await expect(
        withFollowUp(async (tx) => {
          await dispatchEventInTransaction(
            tx,
            "org-1",
            "ws-1",
            cardEvent("card.created", { id: "c1" }),
          );
          const rows = await tx.select().from(outboxTable);
          wrote = rows.length > 0;
          throw new Error("rollback");
        }),
      ).rejects.toThrow("rollback");
      expect(wrote).toBe(true);
      await expect(
        (async () => {
          const txRows = await db().select().from(outboxTable);
          return txRows.length;
        })(),
      ).resolves.toBe(0);
    });
  });

  describe("dispatchWebhookEvent", () => {
    it("delivers a trigger_run event to a Webhook subscribed to it", async () => {
      await seedWebhook({
        events: ["trigger_run.succeeded", "trigger_run.failed"],
      });
      await dispatchWebhookEvent("org-1", "ws-1", {
        event: "trigger_run.succeeded",
        data: {
          runId: "run-1",
          status: "success",
          startedAt: new Date(),
          completedAt: new Date(),
          errorMessage: null,
          triggerId: "trigger-1",
          triggerName: "Trigger",
          triggerType: "event",
          agentId: "agent-1",
          eventType: null,
          entityId: null,
          unloadedToolSets: [],
          failedToolCalls: 0,
        },
      });
      clearPendingTriggers();
      await sweepOutbox(new Date());

      expect(mockDeliverWebhook).toHaveBeenCalledTimes(1);
      const body = JSON.parse(
        mockDeliverWebhook.mock.calls[0][1] as string,
      ) as { event: string; data: { runId: string } };
      expect(body.event).toBe("trigger_run.succeeded");
      expect(body.data.runId).toBe("run-1");
    });

    it("deduplicates the same trigger_run announcement", async () => {
      await seedWebhook({ events: ["trigger_run.failed"] });
      const payload = {
        event: "trigger_run.failed" as const,
        data: {
          runId: "run-1",
          status: "failed" as const,
          startedAt: new Date(),
          completedAt: new Date(),
          errorMessage: "boom",
          triggerId: "trigger-1",
          triggerName: "Trigger",
          triggerType: "event" as const,
          agentId: "agent-1",
          eventType: null,
          entityId: null,
          unloadedToolSets: [],
          failedToolCalls: 0,
        },
      };
      await dispatchWebhookEvent("org-1", "ws-1", payload);
      await dispatchWebhookEvent("org-1", "ws-1", payload);
      clearPendingTriggers();
      expect(await outboxRows()).toHaveLength(1);
      await sweepOutbox(new Date());

      expect(await outboxRows()).toHaveLength(0);
      expect(mockDeliverWebhook).toHaveBeenCalledTimes(1);
    });
  });
});
