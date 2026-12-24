import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0117_delete_agentless_chats";

let pg: PGlite;

const ids = async (sql: string) =>
  (await pg.query<{ id: string }>(sql)).rows.map(({ id }) => id);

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
      VALUES ('agent-ws', 'ws-1', NULL, 'p1', 'Workspace Agent', 'Helps', 'm'),
             ('agent-shared', NULL, 'org-1', 'p1', 'Shared Agent', 'Helps', 'm');
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('t1', 'ws-1', 'agent-ws', 'cron', 'Digest', 'Summarise', '{}');
    INSERT INTO "trigger_run" ("id", "trigger_id", "status")
      VALUES ('run-1', 't1', 'success');
    INSERT INTO "chat" ("id", "workspace_id", "agent_id", "trigger_run_id")
      VALUES ('chat-kept', 'ws-1', 'agent-ws', NULL),
             ('chat-shared', 'ws-1', 'agent-shared', NULL),
             ('chat-none', 'ws-1', NULL, NULL),
             ('chat-gone', 'ws-1', 'deleted-agent', NULL),
             ('chat-trigger', 'ws-1', NULL, 'run-1');
    INSERT INTO "chat_message" ("chat_id", "id", "role", "parts")
      VALUES ('chat-kept', 'msg-kept', 'user', '[]'),
             ('chat-none', 'msg-none', 'user', '[]'),
             ('chat-gone', 'msg-gone', 'user', '[]'),
             ('chat-trigger', 'msg-trigger', 'user', '[]');
    INSERT INTO "chat_summary" ("id", "chat_id", "anchor_id", "covered_ids", "text")
      VALUES ('sum-kept', 'chat-kept', 'msg-kept', '[]', 'Kept'),
             ('sum-none', 'chat-none', 'msg-none', '[]', 'Deleted'),
             ('sum-gone', 'chat-gone', 'msg-gone', '[]', 'Deleted');
    INSERT INTO "artifact" ("id", "workspace_id", "source_chat_id", "title", "type")
      VALUES ('art-kept', 'ws-1', 'chat-kept', 'Kept', 'markdown'),
             ('art-none', 'ws-1', 'chat-none', 'Deleted source', 'markdown'),
             ('art-gone', 'ws-1', 'chat-gone', 'Deleted source too', 'markdown');
    INSERT INTO "notification" ("id", "workspace_id", "body", "source_chat_id")
      VALUES ('note-kept', 'ws-1', 'Kept', 'chat-kept'),
             ('note-none', 'ws-1', 'Deleted source', 'chat-none');
  `);
  await applyMigration(pg, MIGRATION);
}, 120_000);

afterAll(() => pg.close());

describe(MIGRATION, () => {
  it("deletes Sessions with no Agent or a deleted Agent, keeping the rest", async () => {
    expect(await ids(`SELECT "id" FROM "chat" ORDER BY "id"`)).toEqual([
      "chat-kept",
      "chat-shared",
    ]);
  });

  it("deletes the messages and summaries of every deleted Session", async () => {
    expect(await ids(`SELECT "id" FROM "chat_message" ORDER BY "id"`)).toEqual([
      "msg-kept",
    ]);
    expect(await ids(`SELECT "id" FROM "chat_summary" ORDER BY "id"`)).toEqual([
      "sum-kept",
    ]);
  });

  it("keeps a Trigger run whose Session is deleted, without its Transcript", async () => {
    expect(await ids(`SELECT "id" FROM "trigger_run" ORDER BY "id"`)).toEqual([
      "run-1",
    ]);
    const transcripts = await pg.query(
      `SELECT "id" FROM "chat" WHERE "trigger_run_id" = 'run-1'`,
    );
    expect(transcripts.rows).toEqual([]);
  });

  it("keeps Artifacts and Notifications from deleted Sessions, clearing their source", async () => {
    const artifacts = await pg.query<{
      id: string;
      source_chat_id: string | null;
    }>(`SELECT "id", "source_chat_id" FROM "artifact" ORDER BY "id"`);
    expect(artifacts.rows).toEqual([
      { id: "art-gone", source_chat_id: null },
      { id: "art-kept", source_chat_id: "chat-kept" },
      { id: "art-none", source_chat_id: null },
    ]);
    const notifications = await pg.query<{
      id: string;
      source_chat_id: string | null;
    }>(`SELECT "id", "source_chat_id" FROM "notification" ORDER BY "id"`);
    expect(notifications.rows).toEqual([
      { id: "note-kept", source_chat_id: "chat-kept" },
      { id: "note-none", source_chat_id: null },
    ]);
  });

  it("records only the deleted Sessions' storage prefixes for cleanup", async () => {
    const { rows } = await pg.query<{ prefix: string }>(
      `SELECT "prefix" FROM "stored_file_cleanup" ORDER BY "prefix"`,
    );
    expect(rows).toEqual([
      { prefix: "org-1/ws-1/chat-gone/" },
      { prefix: "org-1/ws-1/chat-none/" },
      { prefix: "org-1/ws-1/chat-trigger/" },
    ]);
  });
});
