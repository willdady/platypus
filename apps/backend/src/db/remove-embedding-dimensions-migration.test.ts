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
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0123_wet_puck";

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

vi.mock("../services/provider.ts", async (importActual) => ({
  ...(await importActual<typeof import("../services/provider.ts")>()),
  openProvider: mockOpenProvider,
}));

vi.mock("../services/embedding.ts", () => ({
  generateEmbedding: mockGenerateEmbedding,
}));

const { processMemoryExtractionBatch } =
  await import("../services/memory-extraction.ts");
const { searchPastSessionRecaps } =
  await import("../services/memory-search.ts");

let pg: PGlite;
beforeAll(async () => {
  // why: migrate only up to this migration so the seed reflects pre-upgrade data
  pg = await migratedPglite(MIGRATION);
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider"
      ("id", "organization_id", "name", "provider_type", "api_key",
       "modelIds", "memory_extraction_model_id", "embedding_model_id", "embedding_dimensions")
      VALUES
        ('p-extract', 'org-1', 'Extract', 'OpenAI', 'k', '[]', 'gpt-4o-mini', NULL, NULL),
        ('p-embed', 'org-1', 'Embed', 'OpenAI', 'k', '[]', 'gpt-4o-mini', 'embed-small', 3);
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-p-extract', 'ws-1', 'provider', 'p-extract'),
             ('att-p-embed', 'ws-1', 'provider', 'p-embed');
    UPDATE "workspace"
      SET "memory_extraction_provider_id" = 'p-extract',
          "memory_embedding_provider_id" = 'p-embed'
      WHERE "id" = 'ws-1';
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-1', 'ws-1', 'p-extract', 'Helper', 'Helps', 'gpt-4o-mini');
    INSERT INTO "agent_session"
      ("id", "workspace_id", "agent_id", "status", "last_turn_at",
       "run_heartbeat_at", "created_at", "memory_extraction_status",
       "last_memory_processed_at")
      VALUES ('s1', 'ws-1', 'agent-1', 'succeeded',
              '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z',
              '2026-01-01T00:00:00.000Z', 'completed',
              '2026-01-02T00:00:00.000Z');
    INSERT INTO "agent_session_recap"
      ("agent_session_id", "recap", "covered_messages", "embedding",
       "embedding_provider_id", "embedding_model_id", "embedding_dimensions")
      VALUES
        ('s1', 'Talked about invoices', '[]'::jsonb, '[1,0,0]'::vector,
         'p-embed', 'embed-small', 3);
  `);
  await applyMigration(pg, MIGRATION);
}, 120_000);
afterAll(() => pg.close());

beforeEach(() => {
  vi.clearAllMocks();
  mockOpenProvider.mockReturnValue({
    languageModel: vi.fn(() => ({ id: "model" })),
  });
  mockGenerateText.mockResolvedValue({ text: "<recap>\nnone\n</recap>" });
});

describe(MIGRATION, () => {
  it("drops embedding_dimensions from both tables", async () => {
    const { rows } = await pg.query<{
      table_name: string;
      column_name: string;
    }>(
      `SELECT "table_name", "column_name" FROM information_schema.columns
         WHERE "column_name" = 'embedding_dimensions'
         ORDER BY "table_name"`,
    );
    expect(rows).toEqual([]);
  });

  it("keeps an embedded recap and its embedding", async () => {
    const { rows } = await pg.query<{
      recap: string;
      embedding: string;
      vector_dims: number;
      embedding_provider_id: string | null;
      embedding_model_id: string | null;
      unchanged: boolean;
    }>(
      `SELECT "recap", "embedding"::text AS embedding,
              vector_dims("embedding")::int AS vector_dims,
              "embedding_provider_id", "embedding_model_id",
              ("embedding" = '[1,0,0]'::vector) AS unchanged
         FROM "agent_session_recap" WHERE "agent_session_id" = 's1'`,
    );
    expect(rows).toEqual([
      {
        recap: "Talked about invoices",
        embedding: "[1,0,0]",
        vector_dims: 3,
        embedding_provider_id: "p-embed",
        embedding_model_id: "embed-small",
        unchanged: true,
      },
    ]);
  });

  it("does not pick the recap up for embedding again", async () => {
    await processMemoryExtractionBatch();

    expect(mockGenerateEmbedding).not.toHaveBeenCalled();
  });

  it("still finds the recap by meaning after the upgrade", async () => {
    mockGenerateEmbedding.mockResolvedValueOnce([1, 0, 0]);

    const results = await searchPastSessionRecaps({
      orgId: "org-1",
      workspaceId: "ws-1",
      agentId: "agent-1",
      sessionId: "current",
      caller: { kind: "user" },
      query: "billing",
      limit: 5,
    });

    expect(results.map((result) => result.id)).toEqual(["s1"]);
  });

  it("embeds the recap again when the Provider's embedding model changes", async () => {
    await pg.exec(
      `UPDATE "provider" SET "embedding_model_id" = 'embed-large' WHERE "id" = 'p-embed'`,
    );
    mockGenerateEmbedding.mockResolvedValueOnce([0, 1, 0]);

    await processMemoryExtractionBatch();

    expect(mockGenerateEmbedding).toHaveBeenCalledWith(
      expect.objectContaining({ id: "p-embed" }),
      "embed-large",
      "Talked about invoices",
      "s1",
      undefined,
    );
    const { rows } = await pg.query<{
      embedding: string;
      embedding_model_id: string | null;
    }>(
      `SELECT "embedding"::text AS embedding, "embedding_model_id"
         FROM "agent_session_recap" WHERE "agent_session_id" = 's1'`,
    );
    expect(rows).toEqual([
      { embedding: "[0,1,0]", embedding_model_id: "embed-large" },
    ]);
  });
});
