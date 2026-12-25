import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedPglite } from "./migrated-pglite.test-fixtures.ts";

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  await pg.exec(`
    DELETE FROM "memory_daily_summary";
    DELETE FROM "workspace";
    DELETE FROM "organization";
    DELETE FROM "user";
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
  `);
});

const insertSummary = (
  id: string,
  date: string,
  embedding: string,
): Promise<unknown> =>
  pg.query(
    `INSERT INTO "memory_daily_summary" ("id", "user_id", "workspace_id", "summary_date", "summary", "embedding")
     VALUES ($1, 'u1', 'ws-1', $2, $1, $3::vector)`,
    [id, date, embedding],
  );

describe("vectors on the migrated schema", () => {
  it("stores vectors and returns them ordered by cosine distance", async () => {
    await insertSummary("aligned", "2026-01-01", "[1,0,0]");
    await insertSummary("orthogonal", "2026-01-02", "[0,1,0]");
    await insertSummary("diagonal", "2026-01-03", "[1,1,0]");

    const { rows } = await pg.query<{ id: string }>(
      `SELECT "id" FROM "memory_daily_summary" ORDER BY "embedding" <=> $1::vector`,
      ["[1,0,0]"],
    );

    expect(rows.map((row) => row.id)).toEqual([
      "aligned",
      "diagonal",
      "orthogonal",
    ]);
  });

  it("holds different dimensions in one column and filters by vector_dims before measuring distance", async () => {
    await insertSummary("small", "2026-01-01", "[1,0]");
    await insertSummary("large-a", "2026-01-02", "[1,0,0]");
    await insertSummary("large-b", "2026-01-03", "[0,1,0]");

    const { rows: dimensions } = await pg.query<{ id: string; dims: number }>(
      `SELECT "id", vector_dims("embedding") AS dims
       FROM "memory_daily_summary" ORDER BY "id"`,
    );
    expect(dimensions).toEqual([
      { id: "large-a", dims: 3 },
      { id: "large-b", dims: 3 },
      { id: "small", dims: 2 },
    ]);

    const { rows } = await pg.query<{ id: string }>(
      `SELECT "id" FROM "memory_daily_summary"
       WHERE vector_dims("embedding") = 3
       ORDER BY "embedding" <=> '[1,0,0]'::vector`,
    );
    expect(rows.map((row) => row.id)).toEqual(["large-a", "large-b"]);
  });
});
