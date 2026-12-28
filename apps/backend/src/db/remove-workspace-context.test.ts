import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0119_smiling_saracen";

let pg: PGlite;
beforeAll(async () => {
  pg = await migratedPglite(MIGRATION);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "context" ("id", "user_id", "workspace_id", "content", "created_at", "updated_at")
      VALUES ('ctx-global', 'u1', NULL, 'Global notes', '2026-01-01', '2026-01-01'),
             ('ctx-workspace', 'u1', 'ws-1', 'Workspace notes', '2026-01-01', '2026-01-01');
  `);
  await applyMigration(pg, MIGRATION);
}, 60_000);
afterAll(() => pg.close());

const sqlstateOf = (sql: string) =>
  pg.query(sql).then(
    () => undefined,
    (e: { code?: string }) => e.code,
  );

describe(MIGRATION, () => {
  it("keeps the global context unchanged and deletes per-Workspace contexts", async () => {
    const { rows } = await pg.query(
      `SELECT "id", "user_id", "content" FROM "context" ORDER BY "id"`,
    );
    expect(rows).toEqual([
      { id: "ctx-global", user_id: "u1", content: "Global notes" },
    ]);
  });

  it("drops the workspace_id column, its index and the old unique constraint", async () => {
    const { rows: columns } = await pg.query<{ column_name: string }>(
      `SELECT "column_name" FROM information_schema.columns
         WHERE "table_name" = 'context' AND "column_name" = 'workspace_id'`,
    );
    expect(columns).toEqual([]);

    const { rows: indexes } = await pg.query<{ indexname: string }>(
      `SELECT "indexname" FROM pg_indexes
         WHERE "tablename" = 'context' AND "indexname" = 'idx_context_workspace_id'`,
    );
    expect(indexes).toEqual([]);

    const { rows: constraints } = await pg.query<{ conname: string }>(
      `SELECT "conname" FROM pg_constraint
         WHERE "conrelid" = 'context'::regclass
           AND "conname" = 'unique_context_user_workspace'`,
    );
    expect(constraints).toEqual([]);
  });

  it("refuses a second context for the same user", async () => {
    expect(
      await sqlstateOf(
        `INSERT INTO "context" ("id", "user_id", "content")
           VALUES ('ctx-again', 'u1', 'Another')`,
      ),
    ).toBe("23505");
  });
});
