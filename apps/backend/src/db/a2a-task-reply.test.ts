import { describe, it, expect, beforeEach, beforeAll, afterAll } from "vitest";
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
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'org-1', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || 'ws-1', 'ws-1', 'provider', 'p1');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p1', 'Helper', 'Helps', 'm', 0);
  `);
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  await pg.exec(`
    DELETE FROM "agent_session";
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id") VALUES ('chat-1', 'ws-1', 'agent-1');
    INSERT INTO "agent_session_message" ("agent_session_id", "id", "parent_id", "role", "parts")
      VALUES ('chat-1', 'msg-a', NULL, 'user', '[]'),
             ('chat-1', 'reply-a', 'msg-a', 'assistant', '[]');
    INSERT INTO "a2a_task" ("id", "agent_session_id", "message_id", "state", "reply_id")
      VALUES ('task-1', 'chat-1', 'msg-a', 'completed', 'reply-a');
  `);
});

const tasks = async () =>
  (
    await pg.query<{
      agent_session_id: string;
      state: string;
      reply_id: string | null;
    }>(`SELECT "agent_session_id", "state", "reply_id" FROM "a2a_task"`)
  ).rows;

describe("a2a_task.reply_id", () => {
  it("is cleared when its reply is removed, leaving the Task and its state", async () => {
    await pg.exec(
      `DELETE FROM "agent_session_message" WHERE "agent_session_id" = 'chat-1' AND "id" = 'reply-a'`,
    );

    expect(await tasks()).toEqual([
      { agent_session_id: "chat-1", state: "completed", reply_id: null },
    ]);
  });

  it("never names a message of another Session", async () => {
    await expect(
      pg.exec(`UPDATE "a2a_task" SET "reply_id" = 'reply-elsewhere'`),
    ).rejects.toThrow(/a2a_task_reply_fk/);
  });

  it("lets the Session be deleted, Task and all", async () => {
    await pg.exec(`DELETE FROM "agent_session" WHERE "id" = 'chat-1'`);

    expect(await tasks()).toEqual([]);
  });
});
