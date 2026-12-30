import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0115_artifact_created_by_agent";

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
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-1', 'ws-1', 'p1', 'Helper', 'Helps', 'm');
    INSERT INTO "chat" ("id", "workspace_id", "agent_id", "title", "status")
      VALUES ('chat-with-agent', 'ws-1', 'agent-1', 'With Agent', 'succeeded'),
             ('chat-no-agent', 'ws-1', NULL, 'No Agent', 'succeeded'),
             ('chat-gone-agent', 'ws-1', 'missing-agent', 'Gone Agent', 'succeeded');
    INSERT INTO "artifact" ("id", "workspace_id", "source_chat_id", "title", "type")
      VALUES ('a-with-agent', 'ws-1', 'chat-with-agent', 'With Agent', 'markdown'),
             ('a-no-chat', 'ws-1', NULL, 'No Chat', 'markdown'),
             ('a-no-agent', 'ws-1', 'chat-no-agent', 'No Agent', 'markdown'),
             ('a-gone-agent', 'ws-1', 'chat-gone-agent', 'Gone Agent', 'markdown');
    INSERT INTO "artifact_version" ("id", "artifact_id", "version", "content", "author")
      VALUES ('a-with-agent-v1', 'a-with-agent', 1, 'Body', 'agent');
  `);
}, 120_000);
afterAll(() => pg.close());

const creatorRows = (pg: PGlite) =>
  pg
    .query<{ id: string; created_by_agent_id: string | null }>(
      `SELECT "id", "created_by_agent_id" FROM "artifact" ORDER BY "id"`,
    )
    .then(({ rows }) => rows);

describe(MIGRATION, () => {
  beforeAll(async () => {
    await applyMigration(pg, MIGRATION);
  }, 120_000);

  it("fills existing Artifacts from their source Session's Agent where it still exists", async () => {
    expect(await creatorRows(pg)).toEqual([
      { id: "a-gone-agent", created_by_agent_id: null },
      { id: "a-no-agent", created_by_agent_id: null },
      { id: "a-no-chat", created_by_agent_id: null },
      { id: "a-with-agent", created_by_agent_id: "agent-1" },
    ]);
  });

  it("keeps the Artifact and clears its creator when the Agent is deleted", async () => {
    await pg.exec(`DELETE FROM "agent" WHERE "id" = 'agent-1'`);

    const { rows } = await pg.query<{
      id: string;
      created_by_agent_id: string | null;
    }>(
      `SELECT "id", "created_by_agent_id" FROM "artifact" WHERE "id" = 'a-with-agent'`,
    );
    expect(rows).toEqual([{ id: "a-with-agent", created_by_agent_id: null }]);
    const versions = await pg.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM "artifact_version" WHERE "artifact_id" = 'a-with-agent'`,
    );
    expect(versions.rows[0].n).toBe(1);
  });
});
