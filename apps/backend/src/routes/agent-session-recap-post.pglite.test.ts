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
import { mockLogger } from "../test-setup.ts";

const { holder, mockGenerateText, mockOpenProvider } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  mockGenerateText: vi.fn(),
  mockOpenProvider: vi.fn(),
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("ai", async (importActual) => ({
  ...(await importActual<typeof import("ai")>()),
  generateText: mockGenerateText,
}));

vi.mock("../services/provider.ts", async (importActual) => ({
  ...(await importActual<typeof import("../services/provider.ts")>()),
  openProvider: mockOpenProvider,
}));

const { default: app } = await import("../server.ts");
const { mockSession } = await import("../test-utils.ts");
const { runRegistry } = await import("../runs/run-registry.ts");

let pg: PGlite;
const BASE = "/organizations/org-1/workspaces/ws-1/sessions";

const reply = (recap: string) => `<recap>\n${recap}\n</recap>`;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('user-1', 'Jane', 'jane@example.com', true, now(), now()),
             ('user-2', 'Nina', 'nina@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role")
      VALUES ('m1', 'org-1', 'user-1', 'admin'), ('m2', 'org-1', 'user-2', 'member');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'user-1', 'Support');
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
  vi.useRealTimers();
  mockSession({ id: "user-1", role: "user" });
  mockOpenProvider.mockReturnValue({
    languageModel: vi.fn(() => ({ id: "model" })),
  });
  mockGenerateText.mockResolvedValue({ text: reply("Updated recap") });
  await pg.exec(`
    DELETE FROM "agent_session";
    DELETE FROM "trigger";
    DELETE FROM "a2a_endpoint";
    UPDATE "workspace"
      SET "memory_extraction_provider_id" = 'p-extract'
      WHERE "id" = 'ws-1';
  `);
});

const seedConversation = async (
  id: string,
  overrides: {
    status?: string;
    triggerRunId?: string | null;
    a2aEndpointId?: string | null;
    parentAgentSessionId?: string | null;
    lastTurnAt?: string | null;
    lastMemoryProcessedAt?: string | null;
    memoryCursorId?: string | null;
    memoryExtractionStatus?: string;
    memoryClaim?: string | null;
    memoryClaimedAt?: string | null;
  } = {},
) => {
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status", "trigger_run_id", "a2a_endpoint_id",
        "parent_agent_session_id",
        "last_turn_at", "last_memory_processed_at", "memory_cursor_id",
        "memory_extraction_status", "memory_claim", "memory_claimed_at")
     VALUES ($1, 'ws-1', 'agent-1', $2, $3, $4, $5,
             COALESCE($6::timestamp, now() - interval '2 hours'),
             $7, $8, $9, $10, $11)`,
    [
      id,
      overrides.status ?? "succeeded",
      overrides.triggerRunId ?? null,
      overrides.a2aEndpointId ?? null,
      overrides.parentAgentSessionId ?? null,
      overrides.lastTurnAt === undefined ? null : overrides.lastTurnAt,
      overrides.lastMemoryProcessedAt ?? null,
      overrides.memoryCursorId ?? null,
      overrides.memoryExtractionStatus ?? "pending",
      overrides.memoryClaim ?? null,
      overrides.memoryClaimedAt ?? null,
    ],
  );
  await pg.query(
    `INSERT INTO "agent_session_message"
       ("agent_session_id", "id", "parent_id", "role", "parts")
     VALUES
       ($1, $2, NULL, 'user', '[{"type":"text","text":"question"}]'::jsonb),
       ($1, $3, $2, 'assistant', '[{"type":"text","text":"answer"}]'::jsonb)`,
    [id, `${id}:0`, `${id}:1`],
  );
  await pg.query(
    `UPDATE "agent_session"
     SET "active_leaf_id" = $2
     WHERE "id" = $1`,
    [id, `${id}:1`],
  );
};

const recapOf = async (id: string) =>
  (
    await pg.query<{ recap: string }>(
      `SELECT "recap" FROM "agent_session_recap" WHERE "agent_session_id" = $1`,
      [id],
    )
  ).rows[0];

const postRecap = (id: string) =>
  app.request(`${BASE}/${id}/recap`, { method: "POST" });

const pause = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

describe("POST /:agentSessionId/recap", () => {
  it("returns 202 and writes the recap in the background", async () => {
    await seedConversation("s1");

    const res = await postRecap("s1");

    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ message: "Recap started" });
    await vi.waitFor(async () => {
      expect(await recapOf("s1")).toEqual({ recap: "Updated recap" });
    });
  });

  it("lets only the Workspace Owner call it", async () => {
    await seedConversation("s1");
    mockSession({ id: "user-2", role: "user" });

    const res = await postRecap("s1");

    expect(res.status).toBe(403);
    expect(mockGenerateText).not.toHaveBeenCalled();
  });

  it("returns 404 for a Session outside the Workspace", async () => {
    const res = await postRecap("missing");

    expect(res.status).toBe(404);
  });

  it("lets the Owner cancel a first Turn while it is still waiting", async () => {
    const aborted = vi.fn();
    const release = runRegistry.onCancel("waiting-session", "ws-1", aborted);
    try {
      const res = await app.request(`${BASE}/waiting-session/cancel`, {
        method: "POST",
      });

      expect(res.status).toBe(200);
      expect(aborted).toHaveBeenCalledTimes(1);
    } finally {
      release();
    }
  });

  it("does nothing for a Trigger run, an A2A Session or a delegated Session", async () => {
    await pg.exec(`
      INSERT INTO "trigger"
        ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config", "extract_memories")
        VALUES ('t1', 'ws-1', 'agent-1', 'cron', 'T', 'Go', '{}', true);
      INSERT INTO "trigger_run" ("id", "trigger_id") VALUES ('run-1', 't1');
      INSERT INTO "a2a_endpoint"
        ("id", "workspace_id", "agent_id", "name", "description", "extract_memories")
        VALUES ('ep-1', 'ws-1', 'agent-1', 'E', 'Helps', true);
    `);
    await seedConversation("parent");
    await seedConversation("trigger", { triggerRunId: "run-1" });
    await seedConversation("a2a", { a2aEndpointId: "ep-1" });
    await seedConversation("delegated", { parentAgentSessionId: "parent" });

    expect((await postRecap("trigger")).status).toBe(202);
    expect((await postRecap("a2a")).status).toBe(202);
    expect((await postRecap("delegated")).status).toBe(202);
    await pause();

    expect(mockGenerateText).not.toHaveBeenCalled();
    expect(await recapOf("trigger")).toBeUndefined();
    expect(await recapOf("a2a")).toBeUndefined();
    expect(await recapOf("delegated")).toBeUndefined();
  });

  it("does nothing when Memory is off", async () => {
    await pg.exec(
      `UPDATE "workspace" SET "memory_extraction_provider_id" = NULL WHERE "id" = 'ws-1'`,
    );
    await seedConversation("s1");

    expect((await postRecap("s1")).status).toBe(202);
    await pause();

    expect(mockGenerateText).not.toHaveBeenCalled();
    expect(await recapOf("s1")).toBeUndefined();
  });

  it("does nothing while the Session is replying", async () => {
    await seedConversation("s1", { status: "running" });

    expect((await postRecap("s1")).status).toBe(202);
    await pause();

    expect(mockGenerateText).not.toHaveBeenCalled();
  });

  it("does not write again for an unchanged Session", async () => {
    await seedConversation("s1");

    expect((await postRecap("s1")).status).toBe(202);
    await vi.waitFor(async () => {
      expect(await recapOf("s1")).toBeDefined();
    });
    mockGenerateText.mockClear();

    expect((await postRecap("s1")).status).toBe(202);
    await pause();

    expect(mockGenerateText).not.toHaveBeenCalled();
  });

  it("causes only one model call when pressed twice while busy", async () => {
    await seedConversation("s1");
    let release!: (value: { text: string }) => void;
    const pending = new Promise<{ text: string }>((resolve) => {
      release = resolve;
    });
    mockGenerateText.mockImplementationOnce(() => pending);

    expect((await postRecap("s1")).status).toBe(202);
    await vi.waitFor(() => expect(mockGenerateText).toHaveBeenCalledTimes(1));
    expect((await postRecap("s1")).status).toBe(202);
    await pause();

    expect(mockGenerateText).toHaveBeenCalledTimes(1);
    release({ text: reply("Updated recap") });
    await vi.waitFor(async () => {
      expect(await recapOf("s1")).toEqual({ recap: "Updated recap" });
    });
  });

  it("logs a background failure without its message and keeps serving", async () => {
    await seedConversation("s1");
    mockGenerateText.mockRejectedValue(
      Object.assign(new Error("SECRET PROVIDER MESSAGE"), {
        statusCode: 500,
      }),
    );

    expect((await postRecap("s1")).status).toBe(202);
    await vi.waitFor(() => {
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          agentSessionId: "s1",
          errorName: "Error",
          httpStatus: 500,
        }),
        "Memory recap extraction LLM call failed",
      );
    });
    const logged = JSON.stringify([
      ...mockLogger.info.mock.calls,
      ...mockLogger.warn.mock.calls,
      ...mockLogger.error.mock.calls,
    ]);
    expect(logged).not.toContain("SECRET PROVIDER MESSAGE");
    expect(logged).not.toContain("question");
    expect(logged).not.toContain("answer");
  });
});
