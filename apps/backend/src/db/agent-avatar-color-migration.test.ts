import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0117_agent_color_and_session_title";

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite(MIGRATION);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support'),
             ('ws-2', 'org-1', 'u1', 'Sales'),
             ('ws-3', 'org-1', 'u1', 'Thirteen');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'org-1', 'P', 'openai', 'k', 'm', '[]');

    INSERT INTO "agent" ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id", "created_at", "archived_at")
      VALUES
        ('s1', NULL, 'org-1', 'p1', 'Shared 1', 'Helps', 'm', '2026-01-01', NULL),
        ('s2', NULL, 'org-1', 'p1', 'Shared 2', 'Helps', 'm', '2026-01-02', NULL),
        ('s3', NULL, 'org-1', 'p1', 'Shared 3', 'Helps', 'm', '2026-01-03', NULL),
        ('w1', 'ws-1', NULL, 'p1', 'Local 1', 'Helps', 'm', '2026-01-04', NULL),
        ('w2', 'ws-1', NULL, 'p1', 'Local 2', 'Helps', 'm', '2026-01-05', NULL),
        ('w-other', 'ws-2', NULL, 'p1', 'Other', 'Helps', 'm', '2026-01-04', NULL),
        ('w-arch', 'ws-1', NULL, 'p1', 'Archived Local', 'Helps', 'm', '2025-12-01', now()),
        ('s-arch', NULL, 'org-1', 'p1', 'Archived Shared', 'Helps', 'm', '2025-11-01', now());

    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-s1', 'ws-1', 'agent', 's1'),
             ('att-s3', 'ws-2', 'agent', 's3');
  `);
  await pg.exec(`
    INSERT INTO "agent" ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id", "created_at")
    SELECT 'w3-' || lpad(n::text, 2, '0'), 'ws-3', NULL, 'p1', 'Thirteen ' || n, 'Helps', 'm',
           timestamp '2026-02-01' + (n || ' minutes')::interval
    FROM generate_series(1, 13) AS n;
  `);
  await applyMigration(pg, MIGRATION);
}, 120_000);

afterAll(() => pg.close());

const colorOf = async (id: string) =>
  (
    await pg.query<{ avatar_color: number }>(
      `SELECT "avatar_color" FROM "agent" WHERE "id" = $1`,
      [id],
    )
  ).rows[0]?.avatar_color;

describe(MIGRATION, () => {
  it("backfills every Agent's colour oldest first by the peers' least used", async () => {
    const expected: Record<string, number> = {
      s1: 0,
      s2: 1,
      s3: 2,
      w1: 1,
      w2: 2,
      "w-other": 0,
      "w-arch": 3,
      "s-arch": 3,
      "w3-01": 0,
      "w3-02": 1,
      "w3-03": 2,
      "w3-04": 3,
      "w3-05": 4,
      "w3-06": 5,
      "w3-07": 6,
      "w3-08": 7,
      "w3-09": 8,
      "w3-10": 9,
      "w3-11": 10,
      "w3-12": 11,
      "w3-13": 0,
    };

    for (const [id, color] of Object.entries(expected)) {
      expect(await colorOf(id), id).toBe(color);
    }
  });

  it("makes avatar_color not null and refuses a colour outside 0 to 11", async () => {
    const { rows } = await pg.query<{ is_nullable: string }>(
      `SELECT "is_nullable" FROM information_schema.columns
        WHERE "table_name" = 'agent' AND "column_name" = 'avatar_color'`,
    );
    expect(rows).toEqual([{ is_nullable: "NO" }]);

    for (const color of [-1, 12]) {
      await expect(
        pg.query(`UPDATE "agent" SET "avatar_color" = $1 WHERE "id" = 's1'`, [
          color,
        ]),
      ).rejects.toThrow(/agent_avatar_color_allowed/);
    }
  });
});
