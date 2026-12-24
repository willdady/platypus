import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0118_remove_task_model";

let pg: PGlite;
beforeAll(async () => {
  pg = await migratedPglite(MIGRATION);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email") VALUES ('u1', 'Jane', 'jane@example.com');
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace"
      ("id", "organization_id", "owner_id", "name", "context")
      VALUES
      ('ws-1', 'org-1', 'u1', 'Support', 'Workspace context');
    INSERT INTO "provider"
      ("id", "workspace_id", "name", "provider_type", "api_key", "modelIds",
       "task_model_id", "task_model_settings", "memory_extraction_model_id",
       "memory_extraction_model_settings")
      VALUES
      ('p1', 'ws-1', 'OpenAI', 'OpenAI', 'sk-test', '[{"id":"gpt-4","passthroughFileTypes":[]}]',
       'gpt-4', '{"temperature":0.2}', 'gpt-4o-mini', '{"temperature":0.3}');
    UPDATE "workspace"
      SET "task_model_provider_id" = 'p1',
          "memory_extraction_provider_id" = 'p1',
          "memory_embedding_provider_id" = 'p1';
    INSERT INTO "blueprint"
      ("id", "organization_id", "name", "context",
       "task_model_provider_id", "memory_extraction_provider_id",
       "memory_embedding_provider_id")
      VALUES
      ('bp-1', 'org-1', 'Starter', 'Blueprint context',
       'p1', 'p1', 'p1');
  `);
  await applyMigration(pg, MIGRATION);
}, 120_000);
afterAll(() => pg.close());

describe(MIGRATION, () => {
  it("drops the task model columns from provider, workspace and blueprint", async () => {
    const { rows } = await pg.query<{ column_name: string }>(
      `SELECT "table_name", "column_name" FROM information_schema.columns
         WHERE "column_name" IN (
           'task_model_id',
           'task_model_settings',
           'task_model_provider_id'
         )
         ORDER BY "table_name", "column_name"`,
    );
    expect(rows).toEqual([]);
  });

  it("drops the task model provider indexes", async () => {
    const { rows } = await pg.query<{ indexname: string }>(
      `SELECT "indexname" FROM pg_indexes
         WHERE "indexname" IN (
           'idx_workspace_task_model_provider_id',
           'idx_blueprint_task_model_provider_id'
         )`,
    );
    expect(rows).toEqual([]);
  });

  it("keeps every other Provider setting", async () => {
    const { rows } = await pg.query(
      `SELECT "name", "modelIds", "memory_extraction_model_id",
              "memory_extraction_model_settings"
         FROM "provider" WHERE "id" = 'p1'`,
    );
    expect(rows).toEqual([
      {
        name: "OpenAI",
        modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
        memory_extraction_model_id: "gpt-4o-mini",
        memory_extraction_model_settings: { temperature: 0.3 },
      },
    ]);
  });

  it("keeps every other Workspace setting", async () => {
    const { rows } = await pg.query(
      `SELECT "name", "context", "memory_extraction_provider_id",
              "memory_embedding_provider_id", "max_daily_summaries"
         FROM "workspace" WHERE "id" = 'ws-1'`,
    );
    expect(rows).toEqual([
      {
        name: "Support",
        context: "Workspace context",
        memory_extraction_provider_id: "p1",
        memory_embedding_provider_id: "p1",
        max_daily_summaries: 90,
      },
    ]);
  });

  it("keeps every other Blueprint setting", async () => {
    const { rows } = await pg.query(
      `SELECT "name", "context", "memory_extraction_provider_id",
              "memory_embedding_provider_id"
         FROM "blueprint" WHERE "id" = 'bp-1'`,
    );
    expect(rows).toEqual([
      {
        name: "Starter",
        context: "Blueprint context",
        memory_extraction_provider_id: "p1",
        memory_embedding_provider_id: "p1",
      },
    ]);
  });
});
