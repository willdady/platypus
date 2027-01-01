import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";

const { holder, mockPrepareTurn, mockValidateTurnAttachments } = vi.hoisted(
  () => ({
    holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
    mockPrepareTurn: vi.fn(),
    mockValidateTurnAttachments: vi.fn(),
  }),
);

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("../services/turn-execution.ts", async (importActual) => ({
  ...(await importActual<typeof import("../services/turn-execution.ts")>()),
  prepareTurn: mockPrepareTurn,
  validateTurnAttachments: mockValidateTurnAttachments,
}));

vi.mock("ai", async () => {
  const actual = await vi.importActual("ai");
  return {
    ...actual,
    streamText: vi.fn(() => ({
      stream: new ReadableStream(),
      usage: Promise.resolve({ inputTokens: 0, outputTokens: 0 }),
    })),
    toUIMessageStream: vi.fn(
      () =>
        new ReadableStream({
          start(controller) {
            controller.close();
          },
        }),
    ),
    createUIMessageStreamResponse: vi.fn(() => new Response("stream")),
    convertToModelMessages: vi.fn().mockReturnValue([]),
    createIdGenerator: vi.fn().mockReturnValue(() => "msg-1"),
    stepCountIs: vi.fn(),
  };
});

const { default: app } = await import("../server.ts");
const { mockSession } = await import("../test-utils.ts");
const { runRegistry } = await import("../runs/run-registry.ts");

let pg: PGlite;

const BASE = "/organizations/org-1/workspaces/ws-1/sessions";

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('user-1', 'Jane', 'jane@example.com', true, now(), now()),
             ('user-2', 'Nina', 'nina@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role")
      VALUES ('m1', 'org-1', 'user-1', 'admin'), ('m2', 'org-1', 'user-2', 'admin');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'user-1', 'Support'),
             ('ws-2', 'org-1', 'user-2', 'Other');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "api_mode", "search_source", "modelIds", "memory_extraction_model_id")
      VALUES ('p-extract', 'org-1', 'Extract', 'OpenAI', 'sk-test', 'responses', 'native', '[]', 'gpt-4o-mini');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-extract' || '-' || 'ws-1', 'ws-1', 'provider', 'p-extract');
    UPDATE "workspace"
      SET "memory_extraction_provider_id" = 'p-extract'
      WHERE "id" = 'ws-1';
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p-extract', 'Agent', 'Helps', 'gpt-4o-mini', 0);
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  mockSession({ id: "user-1", role: "user" });
  mockValidateTurnAttachments.mockResolvedValue(undefined);
  mockPrepareTurn.mockResolvedValue({
    stream: { model: {}, tools: {}, system: "", messages: [], maxSteps: 1 },
    resolved: {
      agentId: "agent-1",
      providerId: "p-extract",
      modelId: "gpt-4o-mini",
    },
    dispose: vi.fn().mockResolvedValue(undefined),
  });
  await pg.exec(`
    DELETE FROM "agent_session";
    UPDATE "workspace"
      SET "memory_extraction_provider_id" = 'p-extract'
      WHERE "id" = 'ws-1';
  `);
});

const seedPreviousWithLiveClaim = async () => {
  await pg.exec(`
    INSERT INTO "agent_session"
      ("id", "workspace_id", "agent_id", "last_turn_at",
       "memory_extraction_status", "memory_claim", "memory_claimed_at")
    VALUES ('prev', 'ws-1', 'agent-1', now() - interval '2 hours',
            'processing', 'live-claim', now());
  `);
};

const startTurnRequest = (agentSessionId: string, signal?: AbortSignal) =>
  app.request(`${BASE}/${agentSessionId}/turns`, {
    method: "POST",
    ...(signal ? { signal } : {}),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      trigger: "submit",
      agentId: "agent-1",
      message: {
        id: `${agentSessionId}:u1`,
        role: "user",
        parts: [{ type: "text", text: "hello" }],
      },
      parentId: null,
    }),
  });

const releasePreviousClaim = () =>
  pg.query(
    `UPDATE "agent_session"
     SET "memory_extraction_status" = 'completed', "memory_claim" = NULL
     WHERE "id" = 'prev'`,
  );

const storedMessage = async (agentSessionId: string, messageId: string) =>
  (
    await pg.query(
      `SELECT 1 FROM "agent_session_message"
       WHERE "agent_session_id" = $1 AND "id" = $2`,
      [agentSessionId, messageId],
    )
  ).rows.length > 0;

describe("first Turn waiting with a live recap claim", () => {
  it("keeps running and stores the message when the request closes", async () => {
    await seedPreviousWithLiveClaim();
    const controller = new AbortController();

    const response = startTurnRequest("new-1", controller.signal);
    await vi.waitFor(() =>
      expect(runRegistry.hasPending("new-1", "ws-1")).toBe(true),
    );
    controller.abort();
    await releasePreviousClaim();

    expect((await response).status).toBe(200);
    await vi.waitFor(async () => {
      expect(await storedMessage("new-1", "new-1:u1")).toBe(true);
    });
    await vi.waitFor(() => expect(runRegistry.has("new-1")).toBe(false));
  });

  it("answers 409 when the Owner stops the waiting Turn", async () => {
    await seedPreviousWithLiveClaim();

    const response = startTurnRequest("new-1");
    await vi.waitFor(() =>
      expect(runRegistry.hasPending("new-1", "ws-1")).toBe(true),
    );
    const cancel = await app.request(`${BASE}/new-1/cancel`, {
      method: "POST",
    });

    expect(cancel.status).toBe(200);
    const result = await response;
    expect(result.status).toBe(409);
    expect(await result.json()).toEqual({
      error: "Run 'new-1' cancelled",
    });
    expect(await storedMessage("new-1", "new-1:u1")).toBe(false);
  });

  it("refuses another Workspace's Owner with not found and lets the Turn go on", async () => {
    await seedPreviousWithLiveClaim();

    const response = startTurnRequest("new-1");
    await vi.waitFor(() =>
      expect(runRegistry.hasPending("new-1", "ws-1")).toBe(true),
    );
    mockSession({ id: "user-2", role: "user" });
    const cancel = await app.request(
      `/organizations/org-1/workspaces/ws-2/sessions/new-1/cancel`,
      { method: "POST" },
    );

    expect(cancel.status).toBe(404);
    expect(await cancel.json()).toEqual({ error: "Session not found" });
    expect(runRegistry.hasPending("new-1", "ws-1")).toBe(true);

    await releasePreviousClaim();
    expect((await response).status).toBe(200);
    await vi.waitFor(async () => {
      expect(await storedMessage("new-1", "new-1:u1")).toBe(true);
    });
    await vi.waitFor(() => expect(runRegistry.has("new-1")).toBe(false));
  });

  it("stops a Turn cancelled while its attachments are validated", async () => {
    const validating = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    mockValidateTurnAttachments.mockImplementationOnce(async () => {
      validating.resolve();
      await release.promise;
    });

    const response = startTurnRequest("new-1");
    await validating.promise;
    expect(runRegistry.has("new-1")).toBe(false);
    const cancel = await app.request(`${BASE}/new-1/cancel`, {
      method: "POST",
    });
    expect(cancel.status).toBe(200);
    release.resolve();

    const result = await response;
    expect(result.status).toBe(409);
    expect(await result.json()).toEqual({ error: "Run 'new-1' cancelled" });
    expect(runRegistry.has("new-1")).toBe(false);
    expect(mockPrepareTurn).not.toHaveBeenCalled();
    expect(await storedMessage("new-1", "new-1:u1")).toBe(false);
  });

  it("cancels only the pending entry of the caller's Workspace", async () => {
    await pg.exec(`
      INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
        VALUES ('shared-id', 'ws-1', 'agent-1');
    `);
    const handle = runRegistry.register("shared-id");
    const pendingInWs2 = vi.fn();
    const release = runRegistry.onCancel("shared-id", "ws-2", pendingInWs2);
    try {
      mockSession({ id: "user-2", role: "user" });
      const res = await app.request(
        `/organizations/org-1/workspaces/ws-2/sessions/shared-id/cancel`,
        { method: "POST" },
      );

      expect(res.status).toBe(200);
      expect(pendingInWs2).toHaveBeenCalledTimes(1);
      expect(handle.signal.aborted).toBe(false);
      expect(runRegistry.has("shared-id")).toBe(true);
    } finally {
      release();
      runRegistry.unregister("shared-id");
    }
  });
});
