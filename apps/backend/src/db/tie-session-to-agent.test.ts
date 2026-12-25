import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0117_delete_agentless_chats";

const drizzleDir = new URL("../../drizzle/", import.meta.url);
const tags = (
  JSON.parse(
    readFileSync(new URL("meta/_journal.json", drizzleDir), "utf8"),
  ) as { entries: { tag: string }[] }
).entries.map((entry) => entry.tag);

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
      VALUES ('agent-1', 'ws-1', NULL, 'p1', 'First', 'Helps', 'm'),
             ('agent-2', 'ws-1', NULL, 'p1', 'Second', 'Helps', 'm');
    INSERT INTO "chat" ("id", "workspace_id", "agent_id")
      VALUES ('session-switched', 'ws-1', 'agent-2');
    INSERT INTO "chat_message" ("chat_id", "id", "parent_id", "role", "parts", "metadata", "created_at")
      VALUES ('session-switched', 'm1', NULL, 'user', '[{"type":"text","text":"Hi"}]', '{"agentId":"agent-1"}', now()),
             ('session-switched', 'm2', 'm1', 'assistant', '[{"type":"text","text":"Hello"}]', '{"agentId":"agent-1"}', now()),
             ('session-switched', 'm3', 'm2', 'user', '[{"type":"text","text":"Again"}]', '{"agentId":"agent-2"}', now()),
             ('session-switched', 'm4', 'm3', 'assistant', '[{"type":"text","text":"Sure"}]', '{"agentId":"agent-2"}', now());
    UPDATE "chat" SET "active_leaf_id" = 'm4' WHERE "id" = 'session-switched';
  `);
  for (const tag of tags.slice(tags.indexOf(MIGRATION))) {
    await applyMigration(pg, tag);
  }
}, 120_000);

afterAll(() => pg.close());

describe("upgrading a Session that switched Agent", () => {
  it("keeps it with the Agent it last used", async () => {
    const { rows } = await pg.query<{
      id: string;
      agent_id: string | null;
      active_leaf_id: string | null;
    }>(
      `SELECT "id", "agent_id", "active_leaf_id" FROM "agent_session" WHERE "id" = 'session-switched'`,
    );
    expect(rows).toEqual([
      {
        id: "session-switched",
        agent_id: "agent-2",
        active_leaf_id: "m4",
      },
    ]);
  });

  it("keeps its Transcript with each message's own Agent metadata", async () => {
    const { rows } = await pg.query<{
      id: string;
      agent_id: string;
    }>(
      `SELECT "id", "metadata"->>'agentId' AS agent_id
         FROM "agent_session_message"
         WHERE "agent_session_id" = 'session-switched'
         ORDER BY "created_at", "id"`,
    );
    expect(rows).toEqual([
      { id: "m1", agent_id: "agent-1" },
      { id: "m2", agent_id: "agent-1" },
      { id: "m3", agent_id: "agent-2" },
      { id: "m4", agent_id: "agent-2" },
    ]);
  });

  it("leaves the column nullable until the constraint lands", async () => {
    const { rows } = await pg.query<{ is_nullable: string }>(
      `SELECT "is_nullable" FROM information_schema.columns
         WHERE "table_name" = 'agent_session' AND "column_name" = 'agent_id'`,
    );
    expect(rows).toEqual([{ is_nullable: "YES" }]);
  });
});
