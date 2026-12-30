import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0118_task_result_per_turn";

let pg: PGlite;
let before: Record<string, unknown>[];

const entries = async () =>
  (
    await pg.query<Record<string, unknown>>(
      `SELECT * FROM "agent_session_inbox" ORDER BY "position"`,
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
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'org-1', 'P', 'OpenAI', 'k', 'm', '[]');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-1', 'ws-1', 'p1', 'Agent', 'Helps', 'm');
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
      VALUES ('parent', 'ws-1', 'agent-1');
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "parent_agent_session_id")
      VALUES ('task-1', 'ws-1', 'agent-1', 'parent'), ('task-2', 'ws-1', 'agent-1', 'parent');
    INSERT INTO "agent_session_inbox"
      ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state", "task_agent_session_id", "task_outcome")
      VALUES ('parent', 'task_result_task-1', 1, 'task_result', NULL, '[{"type":"text","text":"Seen"}]', 'delivered', 'task-1', 'succeeded'),
             ('parent', 'task_result_task-2', 2, 'task_result', NULL, '[{"type":"text","text":"Waits"}]', 'waiting', 'task-2', 'failed'),
             ('parent', 'typed', 3, 'user', 'queue', '[]', 'waiting', NULL, NULL);
  `);
  before = await entries();
  await applyMigration(pg, MIGRATION);
}, 120_000);

afterAll(() => pg.close());

describe(MIGRATION, () => {
  it("keeps a waiting and a delivered result as they are, naming no Turn and no requests", async () => {
    expect(before).toHaveLength(3);
    expect(await entries()).toEqual(
      before.map((entry) => ({
        ...entry,
        task_turn_id: null,
        task_requests: null,
      })),
    );
  });

  it("accepts a new result beside an old one for the same delegated Session", async () => {
    await pg.exec(`
      INSERT INTO "agent_session_inbox"
        ("agent_session_id", "id", "position", "kind", "parts", "task_agent_session_id", "task_outcome", "task_turn_id", "task_requests")
        VALUES ('parent', 'task_result_turn-2', 4, 'task_result', '[]', 'task-1', 'succeeded', 'turn-2', '[{"toolCallId":"call-2","text":"More"}]');
    `);
    expect(await entries()).toHaveLength(4);
  });
});
