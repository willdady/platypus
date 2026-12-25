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
import crypto from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { seedA2aWorkspace } from "./a2a.test-fixtures.ts";
import {
  outbox as outboxTable,
  webhook as webhookTable,
} from "../db/schema.ts";
import { cardEvent, notificationEvent } from "../test-utils.ts";
import { logger } from "../logger.ts";
import type { WebhookEventPayload } from "@platypus/schemas";

const { holder, mockCheckEgress } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  mockCheckEgress: vi.fn(),
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("../utils/egress-guard.ts", () => ({
  checkEgress: mockCheckEgress,
}));

vi.mock("./trigger-firing.ts", () => ({
  fireTrigger: vi.fn(),
}));

import {
  dispatchWebhookEvent as dispatchWebhookEventInTransaction,
  dispatchEvent as dispatchEventInTransaction,
} from "./event-dispatch.ts";
import {
  clearOutboxTimers,
  sweepOutbox,
  WEBHOOK_MAX_AGE_MS,
} from "./outbox.ts";
import { postWithRetries } from "./webhook-delivery.ts";
import { transactionWithFollowUp, type FollowUpTx } from "../db/transaction.ts";

interface WebhookFetchOptions {
  method: string;
  redirect: string;
  headers: Record<string, string>;
  body: string;
}

const getFetchCall = (
  calls: Parameters<typeof fetch>[],
  index: number,
): [string, WebhookFetchOptions] => {
  const [url, opts] = calls[index];
  return [url as string, opts as WebhookFetchOptions];
};

let pg: PGlite;
const db = () => holder.db!;
const mockFetch = vi.fn<typeof fetch>();

const withFollowUp = <T>(work: (tx: FollowUpTx) => Promise<T>) =>
  transactionWithFollowUp(
    db() as unknown as Parameters<typeof transactionWithFollowUp>[0],
    work,
  );

const dispatchWebhookEvent = (
  orgId: string,
  workspaceId: string,
  payload: Parameters<typeof dispatchWebhookEventInTransaction>[3],
) =>
  withFollowUp((tx) =>
    dispatchWebhookEventInTransaction(tx, orgId, workspaceId, payload),
  );

const dispatchEvent = (
  orgId: string,
  workspaceId: string,
  payload: Parameters<typeof dispatchEventInTransaction>[3],
) =>
  withFollowUp((tx) =>
    dispatchEventInTransaction(tx, orgId, workspaceId, payload),
  );

const sampleWebhook = {
  id: "wh-1",
  workspaceId: "ws-1",
  name: "Test Webhook",
  url: "https://example.com/webhook",
  signingSecret: "test-secret-key",
  headers: null as Record<string, string> | null,
  enabled: true,
  events: [
    "notification.created",
    "notification.updated",
    "notification.read",
    "notification.dismissed",
    "card.created",
    "card.updated",
    "card.deleted",
    "trigger_run.succeeded",
  ],
  createdAt: new Date(),
  updatedAt: new Date(),
};

const seedWebhook = async (over: Partial<typeof sampleWebhook> = {}) => {
  const hook = { ...sampleWebhook, ...over };
  await db().insert(webhookTable).values(hook);
};

const rows = () => db().select().from(outboxTable);

const deliverNow = async (
  payload: ReturnType<typeof notificationEvent>,
  now?: Date,
) => {
  await dispatchWebhookEvent("org-1", "ws-1", payload);
  clearOutboxTimers();
  // why: the row is due from when it was dispatched; an earlier clock misses it when the millisecond ticks
  await sweepOutbox(now ?? new Date());
};

beforeAll(async () => {
  pg = await migratedPglite();
  await seedA2aWorkspace(pg);
  holder.db = drizzle(pg);
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  clearOutboxTimers();
  vi.useRealTimers();
  global.fetch = mockFetch;
  mockFetch.mockReset();
  mockFetch.mockResolvedValue({ ok: true } as Response);
  mockCheckEgress.mockResolvedValue({ allowed: true });
  await pg.exec(`DELETE FROM "outbox"; DELETE FROM "webhook";`);
});

afterEach(() => {
  clearOutboxTimers();
  vi.useRealTimers();
});

describe("Webhook Delivery Service", () => {
  it("delivers webhook with correct headers and body", async () => {
    await seedWebhook();
    const created = notificationEvent("notification.created");

    await deliverNow(created);

    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, options] = getFetchCall(mockFetch.mock.calls, 0);
    expect(url).toBe("https://example.com/webhook");
    expect(options.method).toBe("POST");
    expect(options.redirect).toBe("manual");
    expect(options.headers["Content-Type"]).toBe("application/json");

    const body = JSON.parse(options.body) as {
      event: string;
      timestamp: string;
      orgId: string;
      workspaceId: string;
      data: unknown;
    };
    expect(options.headers["X-Webhook-Timestamp"]).toBe(body.timestamp);
    expect(new Date(body.timestamp).toISOString()).toBe(body.timestamp);
    expect(body.event).toBe("notification.created");
    expect(body.orgId).toBe("org-1");
    expect(body.workspaceId).toBe("ws-1");
    expect(body.data).toEqual(
      JSON.parse(JSON.stringify(created.data)) as unknown,
    );
    expect(await rows()).toHaveLength(0);
  });

  it("tries delivery immediately on a healthy system", async () => {
    await seedWebhook();
    await dispatchWebhookEvent(
      "org-1",
      "ws-1",
      notificationEvent("notification.created"),
    );
    await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledOnce());
  });

  it("computes correct HMAC-SHA256 signature", async () => {
    await seedWebhook();
    await deliverNow(notificationEvent("notification.created"));

    const [, options] = getFetchCall(mockFetch.mock.calls, 0);
    const signature = options.headers["X-Webhook-Signature"];
    const expectedSignature = crypto
      .createHmac("sha256", sampleWebhook.signingSecret)
      .update(options.body)
      .digest("hex");
    expect(signature).toBe(expectedSignature);
  });

  it("keeps the same body and signature across retries", async () => {
    await seedWebhook();
    mockFetch
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValueOnce({ ok: true } as Response);
    const t0 = new Date(Date.now() + 1_000);

    await deliverNow(notificationEvent("notification.created"), t0);
    expect(mockFetch).toHaveBeenCalledOnce();
    expect((await rows())[0].status).toBe("pending");

    await sweepOutbox(new Date(t0.getTime() + 1_000));
    expect(mockFetch).toHaveBeenCalledTimes(2);
    const [, first] = getFetchCall(mockFetch.mock.calls, 0);
    const [, second] = getFetchCall(mockFetch.mock.calls, 1);
    expect(second.body).toBe(first.body);
    expect(second.headers["X-Webhook-Signature"]).toBe(
      first.headers["X-Webhook-Signature"],
    );
    expect(second.headers["X-Webhook-Timestamp"]).toBe(
      first.headers["X-Webhook-Timestamp"],
    );
    expect(await rows()).toHaveLength(0);
  });

  it("backs off between failed attempts", async () => {
    await seedWebhook();
    mockFetch.mockRejectedValue(new Error("Network error"));
    const t0 = new Date(Date.now() + 1_000);

    await deliverNow(notificationEvent("notification.created"), t0);
    expect(mockFetch).toHaveBeenCalledOnce();
    const row = (await rows())[0];
    expect(row.availableAt.getTime()).toBeGreaterThan(t0.getTime());

    await sweepOutbox(new Date(t0.getTime() + 100));
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it("includes custom headers in request", async () => {
    await seedWebhook({
      headers: { Authorization: "Bearer token123", "X-Custom": "value" },
    });
    await deliverNow(notificationEvent("notification.created"));

    const [, options] = getFetchCall(mockFetch.mock.calls, 0);
    expect(options.headers["Authorization"]).toBe("Bearer token123");
    expect(options.headers["X-Custom"]).toBe("value");
  });

  it("delivers to multiple webhooks", async () => {
    await seedWebhook();
    await seedWebhook({
      id: "wh-2",
      url: "https://other.com/webhook",
      signingSecret: "other-secret",
    });
    const created = cardEventForTests();

    await dispatchWebhookEvent("org-1", "ws-1", created);
    clearOutboxTimers();
    await sweepOutbox(new Date());

    expect(mockFetch).toHaveBeenCalledTimes(2);
    const [url1, opts1] = getFetchCall(mockFetch.mock.calls, 0);
    const [url2, opts2] = getFetchCall(mockFetch.mock.calls, 1);
    expect(url1).toBe("https://example.com/webhook");
    expect(url2).toBe("https://other.com/webhook");
    expect(opts1.headers["X-Webhook-Signature"]).not.toBe(
      opts2.headers["X-Webhook-Signature"],
    );
  });

  it("continues delivery when one webhook fails", async () => {
    await seedWebhook();
    await seedWebhook({
      id: "wh-2",
      url: "https://other.com/webhook",
      signingSecret: "other-secret",
    });
    mockFetch
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValueOnce({ ok: true } as Response);

    await dispatchWebhookEvent(
      "org-1",
      "ws-1",
      notificationEvent("notification.created"),
    );
    clearOutboxTimers();
    await sweepOutbox(new Date());

    expect(mockFetch).toHaveBeenCalledTimes(2);
    const deliveries = await rows();
    expect(deliveries.map((row) => row.status)).toEqual(["pending"]);
  });

  it("does not deliver to a URL the network policy blocks", async () => {
    await seedWebhook();
    mockCheckEgress.mockResolvedValue({
      allowed: false,
      reason: "'example.com' resolves to 127.0.0.1 (loopback)",
    });

    await deliverNow(notificationEvent("notification.created"));

    expect(mockCheckEgress).toHaveBeenCalledWith(
      "https://example.com/webhook",
      { allowPrivateNetworks: undefined },
    );
    expect(mockFetch).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ url: "https://example.com/webhook" }),
      "Webhook delivery blocked by network policy",
    );
  });

  it("marks a row past its 24-hour expiry dropped and never sends it", async () => {
    await seedWebhook();
    const created = notificationEvent("notification.created");
    await dispatchWebhookEvent("org-1", "ws-1", created);
    clearOutboxTimers();
    const t0 = new Date("2026-01-01T00:00:00Z");
    await pg.exec(
      `UPDATE "outbox" SET "expires_at" = '${new Date(
        t0.getTime() + WEBHOOK_MAX_AGE_MS,
      ).toISOString()}', "available_at" = '${t0.toISOString()}'`,
    );

    await sweepOutbox(new Date(t0.getTime() + WEBHOOK_MAX_AGE_MS + 1));

    expect(mockFetch).not.toHaveBeenCalled();
    expect(await rows()).toHaveLength(0);
  });

  it("still attempts a row just before its expiry", async () => {
    await seedWebhook();
    await dispatchWebhookEvent(
      "org-1",
      "ws-1",
      notificationEvent("notification.created"),
    );
    clearOutboxTimers();
    const t0 = new Date("2026-01-01T00:00:00Z");
    await pg.exec(
      `UPDATE "outbox" SET "expires_at" = '${new Date(
        t0.getTime() + WEBHOOK_MAX_AGE_MS,
      ).toISOString()}', "available_at" = '${t0.toISOString()}'`,
    );

    await sweepOutbox(new Date(t0.getTime() + WEBHOOK_MAX_AGE_MS - 1));

    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it("delivers a dispatchEvent webhook and skips disabled or unsubscribed Webhooks", async () => {
    await seedWebhook();
    await seedWebhook({ id: "wh-off", enabled: false });
    await seedWebhook({
      id: "wh-other",
      url: "https://other.com/webhook",
      events: ["card.deleted"],
    });

    await dispatchEvent(
      "org-1",
      "ws-1",
      notificationEvent("notification.created"),
    );
    clearOutboxTimers();
    await sweepOutbox(new Date());

    expect(mockFetch).toHaveBeenCalledOnce();
    expect(getFetchCall(mockFetch.mock.calls, 0)[0]).toBe(
      "https://example.com/webhook",
    );
  });

  it("never writes the Webhook signing secret into the outbox row", async () => {
    await seedWebhook();
    await dispatchWebhookEvent(
      "org-1",
      "ws-1",
      notificationEvent("notification.created"),
    );
    clearOutboxTimers();

    const [queued] = await rows();
    expect(JSON.stringify(queued.payload)).not.toContain(
      sampleWebhook.signingSecret,
    );
  });

  it.each([
    ["disabled", `UPDATE "webhook" SET "enabled" = false`],
    ["re-pointed", `UPDATE "webhook" SET "url" = 'https://other.example/hook'`],
    ["with a rotated secret", `UPDATE "webhook" SET "signing_secret" = 'new'`],
  ])("drops a queued delivery when the Webhook is %s", async (_label, sql) => {
    await seedWebhook();
    await dispatchWebhookEvent(
      "org-1",
      "ws-1",
      notificationEvent("notification.created"),
    );
    clearOutboxTimers();
    await pg.exec(sql);

    await sweepOutbox(new Date());

    expect(mockFetch).not.toHaveBeenCalled();
    expect(await rows()).toHaveLength(0);
  });

  it("aborts an attempt that outlives the 10s timeout", async () => {
    vi.useFakeTimers();
    mockFetch.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        }),
    );

    const pending = postWithRetries({
      url: "https://example.com/webhook",
      body: "{}",
      headers: {},
      label: "Webhook",
    });
    await vi.advanceTimersByTimeAsync(10_000);

    await expect(pending).resolves.toBe("unknown");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ error: "aborted" }),
      "Webhook delivery attempt failed",
    );
  });
});

const cardEventForTests = (): WebhookEventPayload =>
  cardEvent("card.created", { id: "c1" });
