import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0118_dazzling_sentinels";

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
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-1', 'ws-1', 'p1', 'Helper', 'Helps', 'm');
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "status")
      VALUES ('session-1', 'ws-1', 'agent-1', 'succeeded');
    INSERT INTO "agent_session_message" ("agent_session_id", "id", "role", "parts")
      VALUES ('session-1', 'message-1', 'user', '[]');
  `);
  await applyMigration(pg, MIGRATION);
}, 120_000);
afterAll(() => pg.close());

const indexDefinitions = async () => {
  const { rows } = await pg.query<{ indexname: string; indexdef: string }>(
    `SELECT "indexname", "indexdef" FROM pg_indexes
       WHERE "tablename" IN ('agent_session', 'agent_session_message')
       ORDER BY "indexname"`,
  );
  return Object.fromEntries(rows.map((row) => [row.indexname, row.indexdef]));
};

describe(MIGRATION, () => {
  it("applies on a database with Session and message rows", async () => {
    const { rows: sessions } = await pg.query<{ id: string }>(
      `SELECT "id" FROM "agent_session" WHERE "id" = 'session-1'`,
    );
    expect(sessions).toEqual([{ id: "session-1" }]);
    const { rows: messages } = await pg.query<{ id: string }>(
      `SELECT "id" FROM "agent_session_message" WHERE "id" = 'message-1'`,
    );
    expect(messages).toEqual([{ id: "message-1" }]);
  });

  it("indexes the Session list order and the own-Session activity lookup", async () => {
    const definitions = await indexDefinitions();
    expect(definitions.idx_agent_session_workspace_last_active).toMatch(
      /btree \(workspace_id, COALESCE\(last_turn_at, created_at\) DESC, id\)/,
    );
    expect(definitions.idx_agent_session_workspace_agent_last_active).toMatch(
      /btree \(workspace_id, agent_id, COALESCE\(last_turn_at, created_at\) DESC\) WHERE \(\(trigger_run_id IS NULL\) AND \(a2a_endpoint_id IS NULL\) AND \(parent_agent_session_id IS NULL\)\)/,
    );
  });

  it("indexes deleted messages only", async () => {
    const definitions = await indexDefinitions();
    expect(definitions.idx_agent_session_message_deleted).toMatch(
      /btree \(agent_session_id, deleted_at\) WHERE \(deleted_at IS NOT NULL\)/,
    );
  });
});
