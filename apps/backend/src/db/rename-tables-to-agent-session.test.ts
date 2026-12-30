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
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-1', 'ws-1', 'p1', 'Agent', 'Helps', 'm');
    INSERT INTO "chat" ("id", "title", "workspace_id", "agent_id", "status")
      VALUES ('chat-1', 'Chat', 'ws-1', 'agent-1', 'succeeded');
    INSERT INTO "chat_message" ("chat_id", "id", "parent_id", "role", "parts")
      VALUES ('chat-1', 'msg-user', NULL, 'user', '[{"type":"text","text":"Hi"}]'),
             ('chat-1', 'msg-reply', 'msg-user', 'assistant', '[{"type":"text","text":"Hello"}]');
    UPDATE "chat" SET "active_leaf_id" = 'msg-user', "memory_cursor_id" = 'msg-user'
      WHERE "id" = 'chat-1';
    INSERT INTO "chat_summary" ("id", "chat_id", "anchor_id", "covered_ids", "text")
      VALUES ('sum-1', 'chat-1', 'msg-user', '["msg-user"]', 'Summary');
    INSERT INTO "a2a_task" ("id", "chat_id", "message_id", "reply_id")
      VALUES ('task-1', 'chat-1', 'msg-user', 'msg-reply');
    INSERT INTO "artifact" ("id", "workspace_id", "source_chat_id", "title", "type")
      VALUES ('art-1', 'ws-1', 'chat-1', 'Plan', 'markdown');
    INSERT INTO "notification" ("id", "workspace_id", "body", "source_chat_id")
      VALUES ('note-1', 'ws-1', 'Hello', 'chat-1');
  `);
  await applyMigration(pg, MIGRATION);
}, 120_000);

afterAll(() => pg.close());

type Row = Record<string, unknown>;
const rows = async <T extends Row = Row>(sql: string) =>
  (await pg.query<T>(sql)).rows;

describe(MIGRATION, () => {
  it("renames the tables and columns, preserving every row and reference", async () => {
    expect(
      await rows(
        `SELECT "id", "workspace_id", "status", "active_leaf_id" FROM "agent_session"`,
      ),
    ).toEqual([
      {
        id: "chat-1",
        workspace_id: "ws-1",
        status: "succeeded",
        active_leaf_id: "msg-user",
      },
    ]);
    expect(
      await rows(
        `SELECT "agent_session_id", "id", "parent_id", "role" FROM "agent_session_message" ORDER BY "id"`,
      ),
    ).toEqual([
      {
        agent_session_id: "chat-1",
        id: "msg-reply",
        parent_id: "msg-user",
        role: "assistant",
      },
      {
        agent_session_id: "chat-1",
        id: "msg-user",
        parent_id: null,
        role: "user",
      },
    ]);
    expect(
      await rows(
        `SELECT "id", "agent_session_id", "anchor_id" FROM "agent_session_summary"`,
      ),
    ).toEqual([
      { id: "sum-1", agent_session_id: "chat-1", anchor_id: "msg-user" },
    ]);
    expect(
      await rows(
        `SELECT "id", "agent_session_id", "message_id", "reply_id" FROM "a2a_task"`,
      ),
    ).toEqual([
      {
        id: "task-1",
        agent_session_id: "chat-1",
        message_id: "msg-user",
        reply_id: "msg-reply",
      },
    ]);
    expect(
      await rows(`SELECT "id", "source_agent_session_id" FROM "artifact"`),
    ).toEqual([{ id: "art-1", source_agent_session_id: "chat-1" }]);
    expect(
      await rows(`SELECT "id", "source_agent_session_id" FROM "notification"`),
    ).toEqual([{ id: "note-1", source_agent_session_id: "chat-1" }]);
  });

  it("keeps the Task with a null reply after deleting the reply message", async () => {
    await pg.exec(
      `DELETE FROM "agent_session_message" WHERE "agent_session_id" = 'chat-1' AND "id" = 'msg-reply'`,
    );

    expect(
      await rows(
        `SELECT "id", "agent_session_id", "message_id", "reply_id" FROM "a2a_task"`,
      ),
    ).toEqual([
      {
        id: "task-1",
        agent_session_id: "chat-1",
        message_id: "msg-user",
        reply_id: null,
      },
    ]);
  });

  it("deletes the conversation's messages, summary and Task, keeping Artifact and Notification with a null source", async () => {
    await pg.exec(`DELETE FROM "agent_session" WHERE "id" = 'chat-1'`);

    expect(await rows(`SELECT "id" FROM "agent_session"`)).toEqual([]);
    expect(await rows(`SELECT "id" FROM "agent_session_message"`)).toEqual([]);
    expect(await rows(`SELECT "id" FROM "agent_session_summary"`)).toEqual([]);
    expect(await rows(`SELECT "id" FROM "a2a_task"`)).toEqual([]);
    expect(
      await rows(
        `SELECT "id", "source_agent_session_id" FROM "artifact" ORDER BY "id"`,
      ),
    ).toEqual([{ id: "art-1", source_agent_session_id: null }]);
    expect(
      await rows(
        `SELECT "id", "source_agent_session_id" FROM "notification" ORDER BY "id"`,
      ),
    ).toEqual([{ id: "note-1", source_agent_session_id: null }]);
  });
});

describe("the migrated schema", () => {
  let migrated: PGlite;

  beforeAll(async () => {
    migrated = await migratedPglite();
  }, 120_000);

  afterAll(() => migrated.close());

  it("has no table, column, index or constraint name containing chat", async () => {
    const names = async (sql: string) =>
      (await migrated.query<{ name: string }>(sql)).rows.map((r) => r.name);

    expect(
      await names(`
        SELECT "table_name" AS name FROM information_schema.tables
          WHERE "table_schema" = 'public' AND "table_name" ILIKE '%chat%'
      `),
    ).toEqual([]);
    expect(
      await names(`
        SELECT "column_name" AS name FROM information_schema.columns
          WHERE "table_schema" = 'public' AND "column_name" ILIKE '%chat%'
      `),
    ).toEqual([]);
    expect(
      await names(`
        SELECT "indexname" AS name FROM pg_indexes
          WHERE "schemaname" = 'public' AND "indexname" ILIKE '%chat%'
      `),
    ).toEqual([]);
    expect(
      await names(`
        SELECT "conname" AS name FROM pg_constraint
          WHERE "connamespace" = 'public'::regnamespace
            AND "contype" <> 'n'
            AND "conname" ILIKE '%chat%'
      `),
    ).toEqual([]);
  });

  it("leaves Better Auth's session table untouched", async () => {
    expect(
      (
        await migrated.query<{ table_name: string }>(`
          SELECT "table_name" FROM information_schema.tables
            WHERE "table_schema" = 'public' AND "table_name" = 'session'
        `)
      ).rows,
    ).toEqual([{ table_name: "session" }]);
    expect(
      (
        await migrated.query<{ column_name: string }>(`
          SELECT "column_name" FROM information_schema.columns
            WHERE "table_schema" = 'public' AND "table_name" = 'session'
            ORDER BY "ordinal_position"
        `)
      ).rows.map((r) => r.column_name),
    ).toEqual([
      "id",
      "expires_at",
      "token",
      "created_at",
      "updated_at",
      "ip_address",
      "user_agent",
      "user_id",
      "impersonated_by",
    ]);
  });
});
