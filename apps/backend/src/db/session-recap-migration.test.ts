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
  `);

  for (const [id, status] of [
    ["completed", "completed"],
    ["failed", "failed"],
    ["processing", "processing"],
  ] as const) {
    await pg.query(
      `INSERT INTO "chat"
         ("id", "title", "workspace_id", "agent_id", "memory_extraction_status",
          "last_memory_processed_at", "last_turn_at")
       VALUES ($1, 'Chat', 'ws-1', 'agent-1', $2, now() - interval '30 minutes', now() - interval '2 hours')`,
      [id, status],
    );
    await pg.query(
      `INSERT INTO "chat_message"
         ("chat_id", "id", "role", "parts", "created_at")
       VALUES ($1, $2, 'user', '[]', now() - interval '3 hours')`,
      [id, `${id}:0`],
    );
    await pg.query(
      `UPDATE "chat"
       SET "active_leaf_id" = $2, "memory_cursor_id" = $2
       WHERE "id" = $1`,
      [id, `${id}:0`],
    );
  }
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

  it("counts every message from before the upgrade as read for User facts, and none after it", async () => {
    await pg.query(
      `INSERT INTO "agent_session_message"
         ("agent_session_id", "id", "role", "parts", "created_at")
       VALUES ('completed', 'after-upgrade', 'user', '[]', now())`,
    );
    const { rows } = await pg.query<{ id: string }>(
      `SELECT "id" FROM "agent_session_message"
         WHERE "memory_facts_read_at" IS NULL`,
    );
    expect(rows).toEqual([{ id: "after-upgrade" }]);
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
