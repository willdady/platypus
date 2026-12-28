import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0120_remove_time_math_identifiers_tool_sets";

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
      VALUES ('agent-all', 'ws-1', NULL, 'p1', 'All', 'Helps', 'm', '["time","math-conversions","identifiers"]'),
             ('agent-none', 'ws-1', NULL, 'p1', 'None', 'Helps', 'm', '["sessions","kanban"]'),
             ('agent-some', 'ws-1', NULL, 'p1', 'Some', 'Helps', 'm', '["sessions","time","kanban","identifiers"]'),
             ('agent-shared', NULL, 'org-1', 'p1', 'Shared', 'Helps', 'm', '["math-conversions","sessions"]');
  `);
  await applyMigration(pg, MIGRATION);
}, 120_000);

afterAll(() => pg.close());

describe(MIGRATION, () => {
  it("drops the removed ids from every Agent, keeping every other id in place", async () => {
    expect(await toolSetIds()).toEqual([
      { id: "agent-all", tool_set_ids: [] },
      { id: "agent-none", tool_set_ids: ["sessions", "kanban"] },
      { id: "agent-shared", tool_set_ids: ["sessions"] },
      { id: "agent-some", tool_set_ids: ["sessions", "kanban"] },
    ]);
  });

  it("is idempotent when applied a second time", async () => {
    const afterFirst = await toolSetIds();
    await expect(applyMigration(pg, MIGRATION)).resolves.toBeUndefined();
    expect(await toolSetIds()).toEqual(afterFirst);
  });
});
