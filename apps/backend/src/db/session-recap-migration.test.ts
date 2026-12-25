import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0126_wise_shadow_king";

let pg: PGlite;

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
    INSERT INTO "agent" ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-1', 'ws-1', NULL, 'p1', 'Agent', 'Helps', 'm');
  `);

  for (const [id, status] of [
    ["completed", "completed"],
    ["failed", "failed"],
    ["processing", "processing"],
  ] as const) {
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "memory_extraction_status",
          "last_memory_processed_at", "last_turn_at")
       VALUES ($1, 'ws-1', 'agent-1', $2, now() - interval '30 minutes', now() - interval '2 hours')`,
      [id, status],
    );
    await pg.query(
      `INSERT INTO "agent_session_message"
         ("agent_session_id", "id", "role", "parts", "created_at", "memory_excluded")
       VALUES ($1, $2, 'user', '[]', now() - interval '3 hours', $3)`,
      [id, `${id}:0`, id === "failed"],
    );
    await pg.query(
      `UPDATE "agent_session"
       SET "active_leaf_id" = $2, "memory_cursor_id" = $2
       WHERE "id" = $1`,
      [id, `${id}:0`],
    );
  }
  await pg.query(
    `INSERT INTO "memory_daily_summary"
       ("id", "user_id", "workspace_id", "summary_date", "summary")
     VALUES ('daily-1', 'u1', 'ws-1', current_date, 'Old daily summary')`,
  );

  await applyMigration(pg, MIGRATION);
}, 120_000);

afterAll(() => pg.close());

describe(MIGRATION, () => {
  it("resets every Session to pending and clears its progress", async () => {
    const { rows } = await pg.query<Record<string, unknown>>(
      `SELECT "id", "memory_extraction_status", "last_memory_processed_at",
              "memory_cursor_id", "memory_attempts", "memory_claim", "memory_claimed_at"
         FROM "agent_session" ORDER BY "id"`,
    );
    expect(rows).toEqual([
      {
        id: "completed",
        memory_extraction_status: "pending",
        last_memory_processed_at: null,
        memory_cursor_id: null,
        memory_attempts: 0,
        memory_claim: null,
        memory_claimed_at: null,
      },
      {
        id: "failed",
        memory_extraction_status: "pending",
        last_memory_processed_at: null,
        memory_cursor_id: null,
        memory_attempts: 0,
        memory_claim: null,
        memory_claimed_at: null,
      },
      {
        id: "processing",
        memory_extraction_status: "pending",
        last_memory_processed_at: null,
        memory_cursor_id: null,
        memory_attempts: 0,
        memory_claim: null,
        memory_claimed_at: null,
      },
    ]);
  });

  it("keeps each message's memory exclusion", async () => {
    const { rows } = await pg.query<{ id: string; memory_excluded: boolean }>(
      `SELECT "id", "memory_excluded" FROM "agent_session_message" ORDER BY "id"`,
    );
    expect(rows).toEqual([
      { id: "completed:0", memory_excluded: false },
      { id: "failed:0", memory_excluded: true },
      { id: "processing:0", memory_excluded: false },
    ]);
  });

  it("keeps the daily summaries table and its rows", async () => {
    const { rows } = await pg.query(
      `SELECT "id", "summary" FROM "memory_daily_summary"`,
    );
    expect(rows).toEqual([{ id: "daily-1", summary: "Old daily summary" }]);
  });

  it("stores one recap per Session and deletes it with the Session", async () => {
    await pg.query(
      `INSERT INTO "agent_session_recap"
         ("agent_session_id", "recap", "covered_messages")
       VALUES ('completed', 'A recap', '[{"id":"completed:0","chars":0}]')`,
    );
    expect(
      (
        await pg.query(
          `SELECT "recap", "covered_messages" FROM "agent_session_recap"
           WHERE "agent_session_id" = 'completed'`,
        )
      ).rows,
    ).toEqual([
      {
        recap: "A recap",
        covered_messages: [{ id: "completed:0", chars: 0 }],
      },
    ]);

    await pg.query(`DELETE FROM "agent_session" WHERE "id" = 'completed'`);
    expect(
      (
        await pg.query(
          `SELECT 1 FROM "agent_session_recap" WHERE "agent_session_id" = 'completed'`,
        )
      ).rows,
    ).toEqual([]);
  });
});
