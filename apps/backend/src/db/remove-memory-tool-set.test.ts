import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0124_boring_morlocks";

let pg: PGlite;

const toolSetIds = async () =>
  (
    await pg.query<{ id: string; tool_set_ids: string[] }>(
      `SELECT "id", "tool_set_ids" FROM "agent" ORDER BY "id"`,
    )
  ).rows;

beforeAll(async () => {
  pg = await migratedPglite(MIGRATION);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "workspace_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'ws-1', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "agent" ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id", "tool_set_ids")
      VALUES ('agent-mixed', 'ws-1', NULL, 'p1', 'Mixed', 'Helps', 'm', '["memory","sessions"]'),
             ('agent-only', 'ws-1', NULL, 'p1', 'Only', 'Helps', 'm', '["memory"]'),
             ('agent-order', 'ws-1', NULL, 'p1', 'Order', 'Helps', 'm', '["sessions","memory","kanban"]'),
             ('agent-none', 'ws-1', NULL, 'p1', 'None', 'Helps', 'm', '["sessions"]'),
             ('agent-shared', NULL, 'org-1', 'p1', 'Shared', 'Helps', 'm', '["memory","kanban"]'),
             ('agent-archived', 'ws-1', NULL, 'p1', 'Archived', 'Helps', 'm', '["memory","sessions"]');
    UPDATE "agent" SET "archived_at" = now() WHERE "id" = 'agent-archived';
  `);
  await applyMigration(pg, MIGRATION);
}, 120_000);

afterAll(() => pg.close());

describe(MIGRATION, () => {
  it("drops memory from every Agent, keeping every other id in place", async () => {
    expect(await toolSetIds()).toEqual([
      { id: "agent-archived", tool_set_ids: ["sessions"] },
      { id: "agent-mixed", tool_set_ids: ["sessions"] },
      { id: "agent-none", tool_set_ids: ["sessions"] },
      { id: "agent-only", tool_set_ids: [] },
      { id: "agent-order", tool_set_ids: ["sessions", "kanban"] },
      { id: "agent-shared", tool_set_ids: ["kanban"] },
    ]);
  });

  it("drops the Workspace retention column and keeps everything else", async () => {
    const { rows } = await pg.query<{ column_name: string }>(
      `SELECT "column_name" FROM information_schema.columns
         WHERE "table_name" = 'workspace' AND "column_name" = 'max_daily_summaries'`,
    );
    expect(rows).toEqual([]);
    const { rows: kept } = await pg.query(
      `SELECT "name", "memory_extraction_provider_id", "memory_embedding_provider_id"
         FROM "workspace" WHERE "id" = 'ws-1'`,
    );
    expect(kept).toEqual([
      {
        name: "Support",
        memory_extraction_provider_id: null,
        memory_embedding_provider_id: null,
      },
    ]);
  });
});
