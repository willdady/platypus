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
import { mockLogger } from "../test-setup.ts";

const { holder, mockGenerateText, mockOpenProvider, mockGenerateEmbedding } =
  vi.hoisted(() => ({
    holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
    mockGenerateText: vi.fn(),
    mockOpenProvider: vi.fn(),
    mockGenerateEmbedding: vi.fn(),
  }));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("ai", () => ({ generateText: mockGenerateText }));

vi.mock("./provider.ts", async (importActual) => ({
  ...(await importActual<typeof import("./provider.ts")>()),
  openProvider: mockOpenProvider,
}));

vi.mock("./embedding.ts", () => ({
  generateEmbedding: mockGenerateEmbedding,
}));

const { processMemoryExtractionBatch, BATCH_DEADLINE_MS } =
  await import("./memory-extraction.ts");
const { RECAP_EMBED_BATCH_LIMIT } = await import("./memory-embedding.ts");

const T0 = new Date("2026-09-01T12:00:00.000Z");
const reply = (recap: string) => `<recap>\n${recap}\n</recap>`;

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support'),
             ('ws-2', 'org-1', 'u1', 'Sales');
    INSERT INTO "provider"
      ("id", "workspace_id", "organization_id", "name", "provider_type", "api_key",
       "modelIds", "memory_extraction_model_id", "embedding_model_id", "embedding_dimensions")
      VALUES ('p-extract1', 'ws-1', NULL, 'E1', 'OpenAI', 'k', '[]', 'gpt-4o-mini', NULL, NULL),
             ('p-embed1', 'ws-1', NULL, 'V1', 'OpenAI', 'k', '[]', 'gpt-4o-mini', 'embed-small', 3),
             ('p-extract2', 'ws-2', NULL, 'E2', 'OpenAI', 'k', '[]', 'gpt-4o-mini', NULL, NULL),
             ('p-embed2', 'ws-2', NULL, 'V2', 'OpenAI', 'k', '[]', 'gpt-4o-mini', 'embed-b', 2);
    UPDATE "workspace"
      SET "memory_extraction_provider_id" = 'p-extract1',
          "memory_embedding_provider_id" = 'p-embed1'
      WHERE "id" = 'ws-1';
    UPDATE "workspace"
      SET "memory_extraction_provider_id" = 'p-extract2',
          "memory_embedding_provider_id" = 'p-embed2'
      WHERE "id" = 'ws-2';
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-1', 'ws-1', 'p-extract1', 'Agent 1', 'Helps', 'gpt-4o-mini'),
             ('agent-2', 'ws-2', 'p-extract2', 'Agent 2', 'Helps', 'gpt-4o-mini');
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  mockOpenProvider.mockReset();
  mockGenerateText.mockReset();
  mockGenerateEmbedding.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  mockOpenProvider.mockReturnValue({
    languageModel: vi.fn(() => ({ id: "model" })),
  });
  mockGenerateText.mockResolvedValue({ text: reply("New recap") });
  mockGenerateEmbedding.mockResolvedValue([0.1, 0.2, 0.3]);
  await pg.exec(`
    DELETE FROM "agent_session";
    DELETE FROM "agent_session_recap";
    DELETE FROM "agent_session_message";
    UPDATE "workspace"
      SET "memory_extraction_provider_id" = 'p-extract1',
          "memory_embedding_provider_id" = 'p-embed1'
      WHERE "id" = 'ws-1';
    UPDATE "workspace"
      SET "memory_extraction_provider_id" = 'p-extract2',
          "memory_embedding_provider_id" = 'p-embed2'
      WHERE "id" = 'ws-2';
    UPDATE "provider"
      SET "embedding_model_id" = 'embed-small',
          "embedding_dimensions" = 3
      WHERE "id" = 'p-embed1';
    UPDATE "provider"
      SET "embedding_model_id" = 'embed-b',
          "embedding_dimensions" = 2
      WHERE "id" = 'p-embed2';
  `);
});

afterEach(() => {
  vi.useRealTimers();
});

const seedSession = async (
  id: string,
  {
    workspaceId = "ws-1",
    agentId = "agent-1",
    lastTurnAt = T0,
  }: { workspaceId?: string; agentId?: string; lastTurnAt?: Date } = {},
) => {
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status", "last_turn_at",
        "run_heartbeat_at", "created_at")
     VALUES ($1, $2, $3, 'succeeded', $4, $4, $4)`,
    [id, workspaceId, agentId, lastTurnAt.toISOString()],
  );
};

const seedQuietConversation = async (id: string) => {
  const old = new Date(T0.getTime() - 2 * 60 * 60 * 1000);
  await seedSession(id, { lastTurnAt: old });
  await pg.query(
    `INSERT INTO "agent_session_message"
       ("agent_session_id", "id", "parent_id", "role", "parts", "created_at")
     VALUES
       ($1, $2, NULL, 'user', $3::jsonb, $4),
       ($1, $5, $2, 'assistant', $6::jsonb, $4)`,
    [
      id,
      `${id}:0`,
      JSON.stringify([{ type: "text", text: "question" }]),
      old.toISOString(),
      `${id}:1`,
      JSON.stringify([{ type: "text", text: "answer" }]),
    ],
  );
  await pg.query(
    `UPDATE "agent_session"
     SET "active_leaf_id" = $2, "memory_cursor_id" = $2
     WHERE "id" = $1`,
    [id, `${id}:1`],
  );
};

const seedRecap = async (
  sessionId: string,
  {
    recap = "recap text",
    embedding = null as string | null,
    providerId = null as string | null,
    modelId = null as string | null,
    dimensions = null as number | null,
  } = {},
) => {
  await pg.query(
    `INSERT INTO "agent_session_recap"
       ("agent_session_id", "recap", "covered_messages", "embedding",
        "embedding_provider_id", "embedding_model_id", "embedding_dimensions")
     VALUES ($1, $2, '[]'::jsonb, $3::vector, $4, $5, $6)`,
    [sessionId, recap, embedding, providerId, modelId, dimensions],
  );
};

const recap = async (sessionId: string) => {
  const row = (
    await pg.query<{
      recap: string;
      embedding: string | number[] | null;
      embedding_provider_id: string | null;
      embedding_model_id: string | null;
      embedding_dimensions: number | null;
    }>(
      `SELECT "recap", "embedding", "embedding_provider_id",
              "embedding_model_id", "embedding_dimensions"
       FROM "agent_session_recap" WHERE "agent_session_id" = $1`,
      [sessionId],
    )
  ).rows[0];
  return {
    ...row,
    embedding:
      typeof row.embedding === "string"
        ? (JSON.parse(row.embedding) as number[])
        : row.embedding,
  };
};

describe("embedding Session recaps", () => {
  it("embeds a recap with no embedding and records the current settings", async () => {
    await seedSession("s1");
    await seedRecap("s1");
    mockGenerateEmbedding.mockResolvedValueOnce([1, 0, 0]);

    await processMemoryExtractionBatch();

    expect(mockGenerateEmbedding).toHaveBeenCalledWith(
      expect.objectContaining({ id: "p-embed1" }),
      "embed-small",
      "recap text",
      "s1",
      undefined,
    );
    expect(await recap("s1")).toEqual({
      recap: "recap text",
      embedding: [1, 0, 0],
      embedding_provider_id: "p-embed1",
      embedding_model_id: "embed-small",
      embedding_dimensions: 3,
    });
  });

  it("replaces old embeddings after a model change with the same or different dimensions", async () => {
    await seedSession("s1");
    await seedRecap("s1", {
      embedding: "[1,0,0]",
      providerId: "p-embed1",
      modelId: "old-model",
      dimensions: 3,
    });

    await pg.exec(
      `UPDATE "provider" SET "embedding_model_id" = 'embed-large', "embedding_dimensions" = 3 WHERE "id" = 'p-embed1'`,
    );
    mockGenerateEmbedding.mockResolvedValueOnce([0, 1, 0]);
    await processMemoryExtractionBatch();

    expect(await recap("s1")).toMatchObject({
      embedding: [0, 1, 0],
      embedding_model_id: "embed-large",
      embedding_dimensions: 3,
    });

    await pg.exec(
      `UPDATE "provider" SET "embedding_model_id" = 'embed-huge', "embedding_dimensions" = 2 WHERE "id" = 'p-embed1'`,
    );
    mockGenerateEmbedding.mockResolvedValueOnce([1, 1]);
    await processMemoryExtractionBatch();

    expect(await recap("s1")).toMatchObject({
      embedding: [1, 1],
      embedding_model_id: "embed-huge",
      embedding_dimensions: 2,
    });
  });

  it("clears the old embedding and writes the new one after saving a new recap", async () => {
    await seedQuietConversation("s1");
    await seedRecap("s1", {
      recap: "Old recap",
      embedding: "[1,0,0]",
      providerId: "p-embed1",
      modelId: "old-model",
      dimensions: 3,
    });
    mockGenerateText.mockResolvedValueOnce({ text: reply("Fresh recap") });
    mockGenerateEmbedding.mockResolvedValueOnce([0, 0, 1]);

    await processMemoryExtractionBatch();

    expect(await recap("s1")).toEqual({
      recap: "Fresh recap",
      embedding: [0, 0, 1],
      embedding_provider_id: "p-embed1",
      embedding_model_id: "embed-small",
      embedding_dimensions: 3,
    });
  });

  it("keeps the saved recap without an embedding when embedding it fails", async () => {
    await seedQuietConversation("s1");
    mockGenerateText.mockResolvedValueOnce({
      text: reply("SECRET FRESH RECAP"),
    });
    mockGenerateEmbedding.mockRejectedValueOnce(
      Object.assign(new Error("upstream failed"), {
        statusCode: 500,
        cause: { code: "upstream" },
      }),
    );

    await processMemoryExtractionBatch();

    expect(await recap("s1")).toEqual({
      recap: "SECRET FRESH RECAP",
      embedding: null,
      embedding_provider_id: null,
      embedding_model_id: null,
      embedding_dimensions: null,
    });
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        errorName: "Error",
        errorCode: "upstream",
        httpStatus: 500,
        workspaceId: "ws-1",
        agentSessionId: "s1",
      }),
      expect.any(String),
    );
    expect(JSON.stringify(mockLogger.warn.mock.calls)).not.toContain(
      "SECRET FRESH RECAP",
    );
  });

  it("embeds at most 100 recaps per run", async () => {
    for (let i = 0; i < RECAP_EMBED_BATCH_LIMIT + 5; i++) {
      await seedSession(`s${i}`);
      await seedRecap(`s${i}`);
    }

    await processMemoryExtractionBatch();

    expect(mockGenerateEmbedding).toHaveBeenCalledTimes(
      RECAP_EMBED_BATCH_LIMIT,
    );
    const remaining = await pg.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM "agent_session_recap" WHERE "embedding" IS NULL`,
    );
    expect(remaining.rows[0]?.count).toBe("5");
  });

  it("stops at the batch deadline", async () => {
    await seedSession("s1");
    await seedRecap("s1", { recap: "first" });
    await seedSession("s2");
    await seedRecap("s2", { recap: "second" });
    mockGenerateEmbedding.mockImplementationOnce(() => {
      vi.setSystemTime(new Date(T0.getTime() + BATCH_DEADLINE_MS + 1));
      return Promise.resolve([1, 0, 0]);
    });

    await processMemoryExtractionBatch();

    expect(mockGenerateEmbedding).toHaveBeenCalledTimes(1);
    expect((await recap("s1")).embedding).toEqual([1, 0, 0]);
    expect((await recap("s2")).embedding).toBeNull();
  });

  it("skips the rest of a Workspace after a failure, then continues with the next Workspace", async () => {
    await seedSession("ws1-a", { workspaceId: "ws-1", agentId: "agent-1" });
    await seedRecap("ws1-a");
    await seedSession("ws1-b", { workspaceId: "ws-1", agentId: "agent-1" });
    await seedRecap("ws1-b");
    await seedSession("ws2-a", { workspaceId: "ws-2", agentId: "agent-2" });
    await seedRecap("ws2-a");
    mockGenerateEmbedding.mockImplementation(
      (_provider: unknown, _model: string, _text: string, id: string) =>
        id.startsWith("ws1-")
          ? Promise.reject(new Error("failed"))
          : Promise.resolve([1, 0]),
    );

    await processMemoryExtractionBatch();

    expect(mockGenerateEmbedding).toHaveBeenCalledTimes(2);
    expect((await recap("ws1-a")).embedding).toBeNull();
    expect((await recap("ws1-b")).embedding).toBeNull();
    expect((await recap("ws2-a")).embedding).toEqual([1, 0]);
  });
  it("embeds a recap that includes words from a steering message", async () => {
    const old = new Date(T0.getTime() - 2 * 60 * 60 * 1000);
    await seedSession("steered", { lastTurnAt: old });
    await pg.query(
      `INSERT INTO "agent_session_message"
         ("agent_session_id", "id", "parent_id", "role", "parts", "created_at")
       VALUES
         ('steered', 's1:0', NULL, 'user', $1::jsonb, $2),
         ('steered', 's1:1', 's1:0', 'assistant', $3::jsonb, $2)`,
      [
        JSON.stringify([{ type: "text", text: "question" }]),
        old.toISOString(),
        JSON.stringify([
          { type: "text", text: "answer" },
          {
            type: "steering-message",
            id: "entry-1",
            parts: [{ type: "text", text: "remember Capybara" }],
          },
        ]),
      ],
    );
    await pg.query(
      `UPDATE "agent_session" SET "active_leaf_id" = 's1:1'
       WHERE "id" = 'steered'`,
    );
    mockGenerateText.mockImplementationOnce((options: { prompt: string }) => {
      const match =
        /<unread-user-messages>\n([\s\S]*?)\n<\/unread-user-messages>/.exec(
          options.prompt,
        );
      return Promise.resolve({ text: reply(match?.[1] ?? "no user words") });
    });

    await processMemoryExtractionBatch();

    expect(mockGenerateEmbedding).toHaveBeenCalledWith(
      expect.objectContaining({ id: "p-embed1" }),
      "embed-small",
      expect.stringContaining("Capybara"),
      "steered",
      undefined,
    );
  });
});
