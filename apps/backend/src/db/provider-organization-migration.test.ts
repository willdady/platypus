import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { readFileSync } from "node:fs";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0116_v5_upgrade";

const { holder } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
}));
vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

const { updateProvider } = await import("../services/provider-write.ts");

const LONG_OLD_NAME = "N".repeat(32);
const LONG_WORKSPACE_NAME = "W".repeat(30);
const EXPECTED_LONG_NAME = `${LONG_OLD_NAME} (${LONG_WORKSPACE_NAME})`;
const EXPECTED_LONG_SUFFIXED_NAME = `${EXPECTED_LONG_NAME} 2`;

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite(MIGRATION);
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES
        ('u1', 'Jane', 'jane@example.com', true, now(), now()),
        ('u2', 'John', 'john@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme'), ('org-2', 'Globex');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES
        ('ws-support', 'org-1', 'u1', 'Support'),
        ('ws-sales', 'org-1', 'u1', 'Sales'),
        ('ws-long', 'org-1', 'u1', '${LONG_WORKSPACE_NAME}'),
        ('ws-globex', 'org-2', 'u2', 'Support');
    INSERT INTO "provider"
      ("id", "workspace_id", "organization_id", "name", "provider_type", "api_key",
       "headers", "base_url", "extraBody", "api_mode", "search_source",
       "security_guardrails", "modelIds", "task_model_id", "memory_extraction_model_id",
       "memory_extraction_model_settings", "embedding_model_id")
      VALUES
        ('p-org-openai', NULL, 'org-1', 'OpenAI', 'OpenAI', 'sk-org-secret',
         '{"Authorization":"Bearer org-secret"}', 'https://org.example', '{"org":true}',
         'responses', 'native', 'org-guard', '[{"id":"m1","passthroughFileTypes":[]}]',
         'm1', 'm1', NULL, 'embed-org'),
        ('p-org-shared', NULL, 'org-1', 'Shared', 'OpenAI', 'k', NULL, NULL, NULL,
         'responses', 'native', NULL, '[{"id":"m1","passthroughFileTypes":[]}]', 'm1', 'm1', NULL, NULL),
        ('p-org-suffixed', NULL, 'org-1', 'Shared (Support)', 'OpenAI', 'k', NULL, NULL, NULL,
         'responses', 'native', NULL, '[{"id":"m1","passthroughFileTypes":[]}]', 'm1', 'm1', NULL, NULL),
        ('p-org-suffixed2', NULL, 'org-1', 'Shared (Support) 2', 'OpenAI', 'k', NULL, NULL, NULL,
         'responses', 'native', NULL, '[{"id":"m1","passthroughFileTypes":[]}]', 'm1', 'm1', NULL, NULL),
        ('p-long-org', NULL, 'org-1', '${LONG_OLD_NAME}', 'OpenAI', 'k', NULL, NULL, NULL,
         'responses', 'native', NULL, '[{"id":"m1","passthroughFileTypes":[]}]', 'm1', 'm1', NULL, NULL),
        ('p-org-long-suffixed', NULL, 'org-1', '${EXPECTED_LONG_NAME}', 'OpenAI', 'k', NULL, NULL, NULL,
         'responses', 'native', NULL, '[{"id":"m1","passthroughFileTypes":[]}]', 'm1', 'm1', NULL, NULL),
        ('p-core', 'ws-support', NULL, 'Core', 'OpenAI', 'sk-core-secret',
         '{"Authorization":"Bearer core-secret"}', 'https://core.example', '{"core":true}',
         'chat', 'none', 'core-guard',
         '[{"id":"m1","passthroughFileTypes":[]},{"id":"m2","passthroughFileTypes":[]}]',
         'm1', 'm1', '{"temperature":0.5}', 'embed-core'),
        ('p-dup-support', 'ws-support', NULL, 'Dupe', 'OpenAI', 'k', NULL, NULL, NULL,
         'responses', 'native', NULL, '[{"id":"m1","passthroughFileTypes":[]}]', 'm1', 'm1', NULL, NULL),
        ('p-dup-sales', 'ws-sales', NULL, 'Dupe', 'OpenAI', 'k', NULL, NULL, NULL,
         'responses', 'native', NULL, '[{"id":"m1","passthroughFileTypes":[]}]', 'm1', 'm1', NULL, NULL),
        ('p-clash', 'ws-support', NULL, 'OpenAI', 'OpenAI', 'k', NULL, NULL, NULL,
         'responses', 'native', NULL, '[{"id":"m1","passthroughFileTypes":[]}]', 'm1', 'm1', NULL, NULL),
        ('p-suffix', 'ws-support', NULL, 'Shared', 'OpenAI', 'k', NULL, NULL, NULL,
         'responses', 'native', NULL, '[{"id":"m1","passthroughFileTypes":[]}]', 'm1', 'm1', NULL, NULL),
        ('p-long', 'ws-long', NULL, '${LONG_OLD_NAME}', 'OpenAI', 'k', NULL, NULL, NULL,
         'responses', 'native', NULL, '[{"id":"m1","passthroughFileTypes":[]}]', 'm1', 'm1', NULL, NULL),
        ('p-globex', 'ws-globex', NULL, 'OpenAI', 'OpenAI', 'k', NULL, NULL, NULL,
         'responses', 'native', NULL, '[{"id":"m1","passthroughFileTypes":[]}]', 'm1', 'm1', NULL, NULL);
    UPDATE "workspace"
      SET "memory_extraction_provider_id" = 'p-core',
          "memory_embedding_provider_id" = 'p-core'
      WHERE "id" = 'ws-support';
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "fallback_provider_id", "fallback_model_id",
       "name", "description", "model_id")
      VALUES
        ('agent-1', 'ws-support', 'p-core', 'p-core', 'm2', 'Helper', 'Helps', 'm1');
  `);
}, 120_000);

afterAll(() => pg.close());

type ProviderRow = {
  id: string;
  name: string;
  organization_id: string;
  provider_type: string;
  api_key: string;
  headers: Record<string, string> | null;
  base_url: string | null;
  extraBody: Record<string, unknown> | null;
  api_mode: string;
  search_source: string;
  security_guardrails: string | null;
  modelIds: unknown;
  memory_extraction_model_id: string;
  memory_extraction_model_settings: Record<string, unknown> | null;
  embedding_model_id: string | null;
};

const finalNames = async () => {
  const { rows } = await pg.query<{
    id: string;
    name: string;
    organization_id: string;
  }>(`SELECT "id", "name", "organization_id" FROM "provider" ORDER BY "id"`);
  return Object.fromEntries(rows.map((r) => [r.id, r]));
};

const attachmentRows = async () => {
  const { rows } = await pg.query<{
    workspace_id: string;
    resource_id: string;
  }>(
    `SELECT "workspace_id", "resource_id" FROM "attachment"
      WHERE "resource_type" = 'provider' ORDER BY "resource_id"`,
  );
  return rows;
};

describe(MIGRATION, () => {
  let before: ProviderRow[];

  beforeAll(async () => {
    const { rows } = await pg.query<ProviderRow>(
      `SELECT "id", "name", "organization_id", "provider_type", "api_key",
              "headers", "base_url", "extraBody", "api_mode", "search_source",
              "security_guardrails", "modelIds", "memory_extraction_model_id",
              "memory_extraction_model_settings", "embedding_model_id"
       FROM "provider" ORDER BY "id"`,
    );
    before = rows;
    await applyMigration(pg, MIGRATION);
  }, 120_000);

  it("keeps IDs, credentials and settings unchanged", async () => {
    const { rows } = await pg.query<ProviderRow>(
      `SELECT "id", "name", "organization_id", "provider_type", "api_key",
              "headers", "base_url", "extraBody", "api_mode", "search_source",
              "security_guardrails", "modelIds", "memory_extraction_model_id",
              "memory_extraction_model_settings", "embedding_model_id"
       FROM "provider" ORDER BY "id"`,
    );
    const beforeById = new Map(before.map((row) => [row.id, row]));
    for (const row of rows) {
      const original = beforeById.get(row.id)!;
      expect(row, row.id).toEqual({
        ...original,
        name: row.name,
        organization_id: row.organization_id,
      });
    }
    const core = rows.find((r) => r.id === "p-core")!;
    expect(core).toMatchObject({
      organization_id: "org-1",
      api_key: "sk-core-secret",
      headers: { Authorization: "Bearer core-secret" },
      base_url: "https://core.example",
      extraBody: { core: true },
      api_mode: "chat",
      search_source: "none",
      security_guardrails: "core-guard",
      embedding_model_id: "embed-core",
      memory_extraction_model_settings: { temperature: 0.5 },
    });
    expect(JSON.parse(JSON.stringify(core.modelIds))).toEqual([
      { id: "m1", passthroughFileTypes: [] },
      { id: "m2", passthroughFileTypes: [] },
    ]);
  });

  it("moves every Workspace Provider to its Workspace's Organization and attaches it back", async () => {
    expect(await finalNames()).toEqual({
      "p-clash": {
        id: "p-clash",
        name: "OpenAI (Support)",
        organization_id: "org-1",
      },
      "p-core": { id: "p-core", name: "Core", organization_id: "org-1" },
      "p-dup-sales": {
        id: "p-dup-sales",
        name: "Dupe (Sales)",
        organization_id: "org-1",
      },
      "p-dup-support": {
        id: "p-dup-support",
        name: "Dupe (Support)",
        organization_id: "org-1",
      },
      "p-globex": { id: "p-globex", name: "OpenAI", organization_id: "org-2" },
      "p-long": {
        id: "p-long",
        name: EXPECTED_LONG_SUFFIXED_NAME,
        organization_id: "org-1",
      },
      "p-long-org": {
        id: "p-long-org",
        name: LONG_OLD_NAME,
        organization_id: "org-1",
      },
      "p-org-long-suffixed": {
        id: "p-org-long-suffixed",
        name: EXPECTED_LONG_NAME,
        organization_id: "org-1",
      },
      "p-org-openai": {
        id: "p-org-openai",
        name: "OpenAI",
        organization_id: "org-1",
      },
      "p-org-shared": {
        id: "p-org-shared",
        name: "Shared",
        organization_id: "org-1",
      },
      "p-org-suffixed": {
        id: "p-org-suffixed",
        name: "Shared (Support)",
        organization_id: "org-1",
      },
      "p-org-suffixed2": {
        id: "p-org-suffixed2",
        name: "Shared (Support) 2",
        organization_id: "org-1",
      },
      "p-suffix": {
        id: "p-suffix",
        name: "Shared (Support) 3",
        organization_id: "org-1",
      },
    });
    expect(EXPECTED_LONG_NAME).toHaveLength(65);
    expect(EXPECTED_LONG_SUFFIXED_NAME).toHaveLength(67);
    expect(await attachmentRows()).toEqual(
      [
        "p-clash",
        "p-core",
        "p-dup-sales",
        "p-dup-support",
        "p-globex",
        "p-long",
        "p-suffix",
      ].map((resource_id) => ({
        resource_id,
        workspace_id:
          resource_id === "p-globex"
            ? "ws-globex"
            : resource_id === "p-dup-sales"
              ? "ws-sales"
              : resource_id === "p-long"
                ? "ws-long"
                : "ws-support",
      })),
    );
  });

  it("leaves each Agent, Fallback model and Memory pointer unchanged", async () => {
    const { rows: agents } = await pg.query(
      `SELECT "provider_id", "fallback_provider_id", "fallback_model_id" FROM "agent"`,
    );
    expect(agents).toEqual([
      {
        provider_id: "p-core",
        fallback_provider_id: "p-core",
        fallback_model_id: "m2",
      },
    ]);
    const { rows: workspaces } = await pg.query(
      `SELECT "memory_extraction_provider_id", "memory_embedding_provider_id" FROM "workspace" WHERE "id" = 'ws-support'`,
    );
    expect(workspaces).toEqual([
      {
        memory_extraction_provider_id: "p-core",
        memory_embedding_provider_id: "p-core",
      },
    ]);
  });

  it("removes the Workspace column, scope check, Workspace indexes and provider_self_management", async () => {
    const { rows: columns } = await pg.query<{
      table_name: string;
      column_name: string;
    }>(
      `SELECT "table_name", "column_name" FROM information_schema.columns
        WHERE "table_schema" = 'public'
          AND (("table_name" = 'provider' AND "column_name" = 'workspace_id')
            OR ("table_name" = 'workspace' AND "column_name" = 'provider_self_management'))`,
    );
    expect(columns).toEqual([]);
    const { rows: constraints } = await pg.query<{ conname: string }>(
      `SELECT "conname" FROM pg_constraint
        WHERE "conname" IN ('provider_scope_exclusive', 'unique_provider_name_workspace')`,
    );
    expect(constraints).toEqual([]);
    const { rows: indexes } = await pg.query<{ indexname: string }>(
      `SELECT "indexname" FROM pg_indexes WHERE "indexname" = 'idx_provider_workspace_id'`,
    );
    expect(indexes).toEqual([]);
    const { rows: notNull } = await pg.query<{ is_nullable: string }>(
      `SELECT "is_nullable" FROM information_schema.columns
        WHERE "table_name" = 'provider' AND "column_name" = 'organization_id'`,
    );
    expect(notNull).toEqual([{ is_nullable: "NO" }]);
  });

  it("saves a renamed Provider without changing its name", async () => {
    const { rows } = await pg.query<ProviderRow>(
      `SELECT * FROM "provider" WHERE "id" = 'p-long'`,
    );
    const row = rows[0];
    const result = await updateProvider("org-1", row.id, {
      name: row.name,
      providerType: "OpenAI",
      apiKey: row.api_key,
      apiMode: "responses",
      searchSource: "native",
      modelIds: [{ id: "m1", passthroughFileTypes: [] }],
      memoryExtractionModelId: "m1",
    });
    expect(result.row.name).toBe(EXPECTED_LONG_SUFFIXED_NAME);
  });

  it("runs the upgrade guide's query on the pre-migration schema", async () => {
    const guide = readFileSync(
      new URL(
        "../../../../apps/docs/content/self-hosting/upgrading.mdx",
        import.meta.url,
      ),
      "utf8",
    );
    const start = guide.indexOf(
      "### Workspace Providers become Organization Providers",
    );
    expect(start).toBeGreaterThan(-1);
    const after = guide.slice(start);
    const end = after.indexOf("\n### ", 1);
    const section = end === -1 ? after : after.slice(0, end);
    const sql = /```sql\n([\s\S]*?)\n```/.exec(section)?.[1];
    expect(sql).toBeDefined();

    const pre = await migratedPglite(MIGRATION);
    try {
      await pre.exec(`
        INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
          VALUES
            ('u1', 'Jane', 'jane@example.com', true, now(), now()),
            ('u2', 'John', 'john@example.com', true, now(), now());
        INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme'), ('org-2', 'Globex');
        INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
          VALUES
            ('ws-1', 'org-1', 'u1', 'Support'),
            ('ws-2', 'org-1', 'u1', 'Sales'),
            ('ws-3', 'org-2', 'u2', 'Support');
        INSERT INTO "provider"
          ("id", "workspace_id", "organization_id", "name", "provider_type", "api_key",
           "headers", "modelIds", "task_model_id", "memory_extraction_model_id")
          VALUES
            ('p-1', 'ws-1', NULL, 'Personal OpenAI', 'OpenAI', 'sk-secret',
             '{"Authorization":"Bearer secret"}', '[]', 'm', 'm'),
            ('p-2', 'ws-2', NULL, 'Another', 'Anthropic', 'sk-another',
             NULL, '[]', 'm', 'm'),
            ('p-3', NULL, 'org-1', 'Org Provider', 'Google', 'sk-org',
             NULL, '[]', 'm', 'm');
      `);
      const result = await pre.query<Record<string, unknown>>(
        sql!.replace(/;\s*$/, ""),
      );
      expect(result.rows).toEqual([
        {
          name: "Another",
          provider_type: "Anthropic",
          workspace: "Sales",
          owner: "Jane",
          organization: "Acme",
        },
        {
          name: "Personal OpenAI",
          provider_type: "OpenAI",
          workspace: "Support",
          owner: "Jane",
          organization: "Acme",
        },
      ]);
      const serialized = JSON.stringify(result.rows);
      expect(serialized).not.toContain("sk-secret");
      expect(serialized).not.toContain("sk-another");
      expect(serialized).not.toContain("Bearer");
    } finally {
      await pre.close();
    }
  });
});
