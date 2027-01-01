import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedPglite } from "./migrated-pglite.test-fixtures.ts";

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p1', 'org-1', 'Provider', 'OpenAI', 'key', '[]', 'm');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || 'ws-1', 'ws-1', 'provider', 'p1');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p1', 'Agent', 'Helps', 'm', 0);
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
      VALUES ('s1', 'ws-1', 'agent-1'), ('s2', 'ws-1', 'agent-1');
    INSERT INTO "agent_session_inbox"
      ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
      VALUES ('s1', 'in-1', 1, 'user', 'steer', '[]', 'waiting');
    INSERT INTO "agent_session_inbox"
      ("agent_session_id", "id", "position", "kind", "delivery", "parts", "task_agent_session_id", "task_outcome")
      VALUES ('s1', 'in-2', 2, 'task_result', NULL, '[]', 's2', 'succeeded');
  `);
}, 60_000);

afterAll(() => pg.close());

describe("agent_session_inbox", () => {
  it("rejects a second row with the same Session and id", async () => {
    await expect(
      pg.query(
        `INSERT INTO "agent_session_inbox"
           ("agent_session_id", "id", "position", "kind", "delivery", "parts")
         VALUES ('s1', 'in-1', 3, 'user', 'queue', '[]')`,
      ),
    ).rejects.toThrow(/agent_session_inbox_agent_session_id_id_pk/);
  });

  it("enforces the closed sets and kind fields", async () => {
    await expect(
      pg.query(
        `INSERT INTO "agent_session_inbox"
           ("agent_session_id", "id", "position", "kind", "delivery", "parts")
         VALUES ('s1', 'bad-kind', 4, 'other', 'queue', '[]')`,
      ),
    ).rejects.toThrow(/agent_session_inbox_kind_allowed/);
    await expect(
      pg.query(
        `INSERT INTO "agent_session_inbox"
           ("agent_session_id", "id", "position", "kind", "delivery", "parts")
         VALUES ('s1', 'bad-delivery', 5, 'user', 'later', '[]')`,
      ),
    ).rejects.toThrow(/agent_session_inbox_delivery_allowed/);
    await expect(
      pg.query(
        `INSERT INTO "agent_session_inbox"
           ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
         VALUES ('s1', 'bad-state', 6, 'user', 'queue', '[]', 'done')`,
      ),
    ).rejects.toThrow(/agent_session_inbox_state_allowed/);
    await expect(
      pg.query(
        `INSERT INTO "agent_session_inbox"
           ("agent_session_id", "id", "position", "kind", "delivery", "parts")
         VALUES ('s1', 'bad-user-task', 7, 'user', 'queue', '[]')`,
      ),
    ).resolves.toBeDefined();
    await expect(
      pg.query(
        `UPDATE "agent_session_inbox" SET "task_outcome" = 'done'
         WHERE "agent_session_id" = 's1' AND "id" = 'bad-user-task'`,
      ),
    ).rejects.toThrow(/agent_session_inbox_kind_fields/);
    await pg.query(
      `DELETE FROM "agent_session_inbox"
       WHERE "agent_session_id" = 's1' AND "id" = 'bad-user-task'`,
    );
  });

  it("keeps one task_result for each Turn and cascades with either Session", async () => {
    await pg.query(
      `INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "parent_agent_session_id")
       VALUES ('s3', 'ws-1', 'agent-1', 's1')`,
    );
    await expect(
      pg.query(
        `INSERT INTO "agent_session_inbox"
           ("agent_session_id", "id", "position", "kind", "delivery", "parts", "task_agent_session_id", "task_turn_id")
         VALUES ('s1', 'turn-1', 6, 'task_result', NULL, '[]', 's2', 't1'),
                ('s1', 'dup-turn', 7, 'task_result', NULL, '[]', 's2', 't1')`,
      ),
    ).rejects.toThrow(/unique_agent_session_inbox_task_turn_id/);
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "task_agent_session_id", "task_turn_id")
       VALUES ('s1', 'turn-1', 6, 'task_result', NULL, '[]', 's2', 't1'),
              ('s1', 'turn-2', 7, 'task_result', NULL, '[]', 's2', 't2')`,
    );
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "task_agent_session_id")
       VALUES ('s1', 'task-3', 8, 'task_result', NULL, '[]', 's3')`,
    );

    await pg.query(`DELETE FROM "agent_session" WHERE "id" = 's2'`);
    const taskResults = await pg.query<{ id: string }>(
      `SELECT "id" FROM "agent_session_inbox" WHERE "kind" = 'task_result' ORDER BY "id"`,
    );
    expect(taskResults.rows).toEqual([{ id: "task-3" }]);

    await pg.query(`DELETE FROM "agent_session" WHERE "id" = 's1'`);
    expect(
      (
        await pg.query(
          `SELECT * FROM "agent_session_inbox" WHERE "agent_session_id" = 's1'`,
        )
      ).rows,
    ).toEqual([]);
  });
});
