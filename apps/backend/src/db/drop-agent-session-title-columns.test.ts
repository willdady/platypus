import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0116_v5_upgrade";

let pg: PGlite;
beforeAll(async () => {
  pg = await migratedPglite(MIGRATION);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email") VALUES ('u1', 'Jane', 'jane@example.com');
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "workspace_id", "name", "provider_type", "api_key", "task_model_id", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'ws-1', 'P', 'openai', 'k', 'm', 'm', '[]');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-1', 'ws-1', 'p1', 'Agent', 'Helps', 'm');
    INSERT INTO "chat" ("id", "workspace_id", "agent_id", "title", "is_pinned", "title_failures", "status")
      VALUES ('chat-1', 'ws-1', 'agent-1', 'Kept', true, 2, 'succeeded');
  `);
  await applyMigration(pg, MIGRATION);
}, 120_000);
afterAll(() => pg.close());

describe(MIGRATION, () => {
  it("drops the title, pin and title-failure columns", async () => {
    const { rows } = await pg.query<{ column_name: string }>(
      `SELECT "column_name" FROM information_schema.columns
         WHERE "table_name" = 'agent_session'
           AND "column_name" IN ('title', 'is_pinned', 'title_failures')`,
    );
    expect(rows).toEqual([]);
  });

  it("keeps the Session row and replaces the pinned index with a created index", async () => {
    const { rows } = await pg.query<{ id: string; status: string }>(
      `SELECT "id", "status" FROM "agent_session" WHERE "id" = 'chat-1'`,
    );
    expect(rows).toEqual([{ id: "chat-1", status: "succeeded" }]);

    const indexes = await pg.query<{ indexname: string }>(
      `SELECT "indexname" FROM pg_indexes WHERE "tablename" = 'agent_session'`,
    );
    const names = indexes.rows.map((row) => row.indexname);
    expect(names).toContain("idx_agent_session_workspace_created");
    expect(names).not.toContain("idx_chat_workspace_pinned_created");
  });
});
