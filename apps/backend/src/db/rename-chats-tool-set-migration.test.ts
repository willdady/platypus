import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0120_rename_chats_tool_set_to_sessions";

let pg: PGlite;

const toolSetIds = async () =>
  (
    await pg.query<{ id: string; tool_set_ids: string[] }>(
      `SELECT "id", "tool_set_ids" FROM "agent" ORDER BY "id"`,
    )
  ).rows.map((row) => ({ ...row, tool_set_ids: row.tool_set_ids }));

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
      VALUES ('agent-chats', 'ws-1', NULL, 'p1', 'Chats', 'Helps', 'm', '["chats"]'),
             ('agent-both', 'ws-1', NULL, 'p1', 'Both', 'Helps', 'm', '["sessions","chats"]'),
             ('agent-neither', 'ws-1', NULL, 'p1', 'Neither', 'Helps', 'm', '["kanban"]'),
             ('agent-empty', 'ws-1', NULL, 'p1', 'Empty', 'Helps', 'm', '[]'),
             ('agent-shared', NULL, 'org-1', 'p1', 'Shared', 'Helps', 'm', '["memory","chats","kanban"]');
  `);
  await applyMigration(pg, MIGRATION);
}, 120_000);

afterAll(() => pg.close());

describe(MIGRATION, () => {
  it("replaces chats with sessions, keeping order and removing duplicates", async () => {
    expect(await toolSetIds()).toEqual([
      { id: "agent-both", tool_set_ids: ["sessions"] },
      { id: "agent-chats", tool_set_ids: ["sessions"] },
      {
        id: "agent-empty",
        tool_set_ids: [],
      },
      { id: "agent-neither", tool_set_ids: ["kanban"] },
      {
        id: "agent-shared",
        tool_set_ids: ["memory", "sessions", "kanban"],
      },
    ]);
  });

  it("leaves an Agent that already has sessions unchanged", async () => {
    await pg.query(
      `UPDATE "agent" SET "tool_set_ids" = '["memory","sessions","kanban"]' WHERE "id" = 'agent-shared'`,
    );
    await applyMigration(pg, MIGRATION);
    expect(
      (await toolSetIds()).find((agent) => agent.id === "agent-shared")
        ?.tool_set_ids,
    ).toEqual(["memory", "sessions", "kanban"]);
  });
});
