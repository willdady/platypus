import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0116_v5_upgrade";

let pg: PGlite;

const agentSearch = async () =>
  (
    await pg.query<{ id: string; search: boolean }>(
      `SELECT "id", "search" FROM "agent" ORDER BY "id"`,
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
    INSERT INTO "provider" ("id", "workspace_id", "name", "provider_type", "api_key", "task_model_id", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'ws-1', 'P', 'openai', 'k', 'm', 'm', '[]');
    INSERT INTO "agent"
      ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id")
      VALUES
        ('agent-all', 'ws-1', NULL, 'p1', 'All', 'Helps', 'm'),
        ('agent-some', 'ws-1', NULL, 'p1', 'Some', 'Helps', 'm'),
        ('agent-none', 'ws-1', NULL, 'p1', 'None', 'Helps', 'm'),
        ('agent-no-triggers', 'ws-1', NULL, 'p1', 'No triggers', 'Helps', 'm');
    INSERT INTO "trigger"
      ("id", "workspace_id", "agent_id", "type", "name", "instruction", "search", "config")
      VALUES
        ('t-all-1', 'ws-1', 'agent-all', 'cron', 'All 1', 'Run', true, '{"cronExpression":"0 9 * * *","timezone":"UTC"}'),
        ('t-all-2', 'ws-1', 'agent-all', 'cron', 'All 2', 'Run', true, '{"cronExpression":"0 9 * * *","timezone":"UTC"}'),
        ('t-some-1', 'ws-1', 'agent-some', 'cron', 'Some on', 'Run', true, '{"cronExpression":"0 9 * * *","timezone":"UTC"}'),
        ('t-some-2', 'ws-1', 'agent-some', 'cron', 'Some off', 'Run', false, '{"cronExpression":"0 9 * * *","timezone":"UTC"}'),
        ('t-none-1', 'ws-1', 'agent-none', 'cron', 'None 1', 'Run', false, '{"cronExpression":"0 9 * * *","timezone":"UTC"}'),
        ('t-none-2', 'ws-1', 'agent-none', 'cron', 'None 2', 'Run', false, '{"cronExpression":"0 9 * * *","timezone":"UTC"}');
  `);
  await applyMigration(pg, MIGRATION);
}, 120_000);

afterAll(() => pg.close());

describe(MIGRATION, () => {
  it("turns Web search on only for Agents with at least one Trigger and every Trigger searching", async () => {
    expect(await agentSearch()).toEqual([
      { id: "agent-all", search: true },
      { id: "agent-no-triggers", search: false },
      { id: "agent-none", search: false },
      { id: "agent-some", search: false },
    ]);
  });

  it("drops the removed search columns", async () => {
    const { rows } = await pg.query<{ table_name: string }>(
      `SELECT "table_name"
         FROM "information_schema"."columns"
         WHERE "table_schema" = 'public'
           AND "column_name" = 'search'
         ORDER BY "table_name"`,
    );
    expect(rows.map((row) => row.table_name)).toEqual([
      "a2a_endpoint",
      "agent",
    ]);
  });
});
