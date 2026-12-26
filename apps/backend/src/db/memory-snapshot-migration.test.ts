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
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "workspace_id", "name", "provider_type", "api_key", "task_model_id", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'ws-1', 'P', 'openai', 'k', 'm', 'm', '[]');
    INSERT INTO "agent" ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-1', 'ws-1', NULL, 'p1', 'Agent', 'Helps', 'm');
    INSERT INTO "chat" ("id", "title", "workspace_id", "agent_id", "memory_snapshot")
      VALUES
        ('with-snapshot', 'Chat', 'ws-1', 'agent-1', 'Rendered daily memory block'),
        ('empty-snapshot', 'Chat', 'ws-1', 'agent-1', NULL);
    INSERT INTO "memory_daily_summary"
      ("id", "user_id", "workspace_id", "summary_date", "summary")
      VALUES ('old-1', 'u1', 'ws-1', current_date, 'Old memory row');
  `);

  await applyMigration(pg, MIGRATION);
}, 120_000);

afterAll(() => pg.close());

describe(MIGRATION, () => {
  it("drops the old memory table", async () => {
    const { rows } = await pg.query<{ table: string | null }>(
      `SELECT to_regclass('public.memory_daily_summary')::text AS "table"`,
    );
    expect(rows).toEqual([{ table: null }]);
  });

  it("clears every stored memory snapshot while keeping the Sessions", async () => {
    const { rows } = await pg.query<{
      id: string;
      memory_snapshot: string | null;
    }>(`SELECT "id", "memory_snapshot" FROM "agent_session" ORDER BY "id"`);
    expect(rows).toEqual([
      { id: "empty-snapshot", memory_snapshot: null },
      { id: "with-snapshot", memory_snapshot: null },
    ]);
  });
});
