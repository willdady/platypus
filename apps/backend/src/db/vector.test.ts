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
    DROP TABLE IF EXISTS vector_probe;
    CREATE TEMP TABLE vector_probe ("id" text PRIMARY KEY, "embedding" vector);
  `);
});

const insert = (id: string, embedding: string): Promise<unknown> =>
  pg.query(
    `INSERT INTO vector_probe ("id", "embedding") VALUES ($1, $2::vector)`,
    [id, embedding],
  );

describe("vectors on the migrated schema", () => {
  it("stores vectors and returns them ordered by cosine distance", async () => {
    await insert("aligned", "[1,0,0]");
    await insert("orthogonal", "[0,1,0]");
    await insert("diagonal", "[1,1,0]");

    const { rows } = await pg.query<{ id: string }>(
      `SELECT "id" FROM vector_probe ORDER BY "embedding" <=> $1::vector`,
      ["[1,0,0]"],
    );

    expect(rows.map((row) => row.id)).toEqual([
      "aligned",
      "diagonal",
      "orthogonal",
    ]);
  });

  it("holds different dimensions in one column and filters by vector_dims before measuring distance", async () => {
    await insert("small", "[1,0]");
    await insert("large-a", "[1,0,0]");
    await insert("large-b", "[0,1,0]");

    const { rows: dimensions } = await pg.query<{ id: string; dims: number }>(
      `SELECT "id", vector_dims("embedding") AS dims
       FROM vector_probe ORDER BY "id"`,
    );
    expect(dimensions).toEqual([
      { id: "large-a", dims: 3 },
      { id: "large-b", dims: 3 },
      { id: "small", dims: 2 },
    ]);

    const { rows } = await pg.query<{ id: string }>(
      `SELECT "id" FROM vector_probe
       WHERE vector_dims("embedding") = 3
       ORDER BY "embedding" <=> '[1,0,0]'::vector`,
    );
    expect(rows.map((row) => row.id)).toEqual(["large-a", "large-b"]);
  });
});
