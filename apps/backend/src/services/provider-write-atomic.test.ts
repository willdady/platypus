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

const { holder } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
}));
vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

const { updateProvider, deleteProvider } = await import("./provider-write.ts");

let pg: PGlite;
beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
}, 60_000);
afterAll(() => pg.close());

const orgScope = { kind: "organization" as const, orgId: "org-1" };

beforeEach(async () => {
  await pg.exec(`
    DELETE FROM "agent";
    DELETE FROM "provider";
    DELETE FROM "organization";
    DELETE FROM "user";
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "embedding_model_id", "modelIds")
      VALUES
        ('p1', 'org-1', 'Primary', 'OpenAI', 'k', 'm', 'embed-small', '[]'),
        ('p2', 'org-1', 'Secondary', 'OpenAI', 'k', 'm', NULL, '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-p1', 'ws-1', 'provider', 'p1'), ('att-p2', 'ws-1', 'provider', 'p2');
    UPDATE "workspace" SET "memory_embedding_provider_id" = 'p1' WHERE "id" = 'ws-1';
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-1', 'ws-1', 'p1', 'Helper', 'Helps', 'm');
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
      VALUES ('session-1', 'ws-1', 'agent-1');
    INSERT INTO "agent_session_recap" ("agent_session_id", "recap", "covered_messages", "embedding")
      VALUES ('session-1', 'Talked about orders', '[]', '[0.1,0.2,0.3]');
  `);
});

const embeddings = async () =>
  (
    await pg.query<{ embedding: unknown }>(
      `SELECT "embedding" FROM "agent_session_recap" ORDER BY "agent_session_id"`,
    )
  ).rows.map((r) => r.embedding);

const provider = async (id: string) =>
  (
    await pg.query<{ name: string; embedding_model_id: string | null }>(
      `SELECT "name", "embedding_model_id" FROM "provider" WHERE "id" = $1`,
      [id],
    )
  ).rows;

describe("updateProvider", () => {
  it("keeps the Provider row when a rename clashes with another name in the Organization", async () => {
    await expect(
      updateProvider(orgScope, "p1", {
        name: "Secondary",
        providerType: "OpenAI",
        apiKey: "k",
        apiMode: "responses",
        searchSource: "native",
        modelIds: [],
        memoryExtractionModelId: "m",
        embeddingModelId: "embed-large",
      }),
    ).rejects.toThrow(
      'A Provider named "Secondary" already exists in this Organization',
    );

    expect(await provider("p1")).toEqual([
      { name: "Primary", embedding_model_id: "embed-small" },
    ]);
  });

  it("leaves stored embeddings untouched when the embedding model changes", async () => {
    await updateProvider(orgScope, "p1", {
      name: "Primary",
      providerType: "OpenAI",
      apiKey: "k",
      apiMode: "responses",
      searchSource: "native",
      modelIds: [],
      memoryExtractionModelId: "m",
      embeddingModelId: "embed-large",
    });

    expect(await embeddings()).not.toContain(null);
    expect(await provider("p1")).toEqual([
      { name: "Primary", embedding_model_id: "embed-large" },
    ]);
  });

  it("refuses switching to Anthropic and keeps embeddings when a Workspace uses the Provider for memory embeddings", async () => {
    await expect(
      updateProvider(orgScope, "p1", {
        name: "Primary",
        providerType: "Anthropic",
        apiKey: "k",
        apiMode: "responses",
        searchSource: "native",
        modelIds: [],
        memoryExtractionModelId: "m",
      }),
    ).rejects.toThrow(
      'Cannot switch to Anthropic: this provider is used for memory embeddings by 1 workspace ("Support"). Switch it to another embedding provider first.',
    );

    expect(await embeddings()).not.toContain(null);
    expect(await provider("p1")).toEqual([
      { name: "Primary", embedding_model_id: "embed-small" },
    ]);
  });
});

describe("deleteProvider", () => {
  it("deletes the Provider row after it is detached and no Agent uses it", async () => {
    await pg.exec(`DELETE FROM "attachment" WHERE "resource_id" = 'p2'`);
    await deleteProvider(orgScope, "p2");

    expect(await provider("p2")).toEqual([]);
  });
});
