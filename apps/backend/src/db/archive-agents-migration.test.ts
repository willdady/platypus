import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0123_careless_hiroim";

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
    INSERT INTO "provider" ("id", "workspace_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'ws-1', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "agent" ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-ws', 'ws-1', NULL, 'p1', 'Workspace Agent', 'Helps', 'm'),
             ('agent-shared', NULL, 'org-1', 'p1', 'Shared Agent', 'Helps', 'm');
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('t1', 'ws-1', 'agent-ws', 'cron', 'Digest', 'Summarise', '{}');
    INSERT INTO "trigger_run" ("id", "trigger_id", "status")
      VALUES ('run-1', 't1', 'success');
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "trigger_run_id")
      VALUES ('session-kept', 'ws-1', 'agent-ws', NULL),
             ('session-shared', 'ws-1', 'agent-shared', NULL),
             ('session-none', 'ws-1', NULL, NULL),
             ('session-gone', 'ws-1', 'deleted-agent', NULL),
             ('session-trigger', 'ws-1', NULL, 'run-1');
    INSERT INTO "agent_session_message" ("agent_session_id", "id", "role", "parts")
      VALUES ('session-kept', 'msg-kept', 'user', '[]'),
             ('session-none', 'msg-none', 'user', '[]'),
             ('session-gone', 'msg-gone', 'user', '[]'),
             ('session-trigger', 'msg-trigger', 'user', '[]');
    INSERT INTO "agent_session_summary" ("id", "agent_session_id", "anchor_id", "covered_ids", "text")
      VALUES ('sum-kept', 'session-kept', 'msg-kept', '[]', 'Kept'),
             ('sum-none', 'session-none', 'msg-none', '[]', 'Deleted'),
             ('sum-gone', 'session-gone', 'msg-gone', '[]', 'Deleted');
    INSERT INTO "artifact" ("id", "workspace_id", "source_agent_session_id", "title", "type")
      VALUES ('art-kept', 'ws-1', 'session-kept', 'Kept', 'markdown'),
             ('art-none', 'ws-1', 'session-none', 'Deleted source', 'markdown'),
             ('art-gone', 'ws-1', 'session-gone', 'Deleted source too', 'markdown');
    INSERT INTO "notification" ("id", "workspace_id", "body", "source_agent_session_id")
      VALUES ('note-kept', 'ws-1', 'Kept', 'session-kept'),
             ('note-none', 'ws-1', 'Deleted source', 'session-none');
  `);
  await applyMigration(pg, MIGRATION);
}, 120_000);

afterAll(() => pg.close());

describe(MIGRATION, () => {
  it("adds archived_at to agents, nullable", async () => {
    const { rows } = await pg.query<{ archived_at: string | null }>(
      `SELECT "archived_at" FROM "agent" ORDER BY "id"`,
    );
    expect(rows).toEqual([
      { archived_at: null },
      { archived_at: null },
    ]);
  });

  it("deletes Sessions with no Agent or a gone Agent, keeping the rest", async () => {
    expect(
      await ids(`SELECT "id" FROM "agent_session" ORDER BY "id"`),
    ).toEqual(["session-kept", "session-shared"]);
  });

  it("deletes the messages and summaries of every deleted Session", async () => {
    expect(
      await ids(`SELECT "id" FROM "agent_session_message" ORDER BY "id"`),
    ).toEqual(["msg-kept"]);
    expect(
      await ids(`SELECT "id" FROM "agent_session_summary" ORDER BY "id"`),
    ).toEqual(["sum-kept"]);
  });

  it("keeps a Trigger run whose Session is deleted, without its Transcript", async () => {
    expect(await ids(`SELECT "id" FROM "trigger_run" ORDER BY "id"`)).toEqual([
      "run-1",
    ]);
  });

  it("keeps Artifacts and Notifications from deleted Sessions, clearing their source", async () => {
    const artifacts = await pg.query<{
      id: string;
      source_agent_session_id: string | null;
    }>(
      `SELECT "id", "source_agent_session_id" FROM "artifact" ORDER BY "id"`,
    );
    expect(artifacts.rows).toEqual([
      { id: "art-gone", source_agent_session_id: null },
      { id: "art-kept", source_agent_session_id: "session-kept" },
      { id: "art-none", source_agent_session_id: null },
    ]);
    const notifications = await pg.query<{
      id: string;
      source_agent_session_id: string | null;
    }>(
      `SELECT "id", "source_agent_session_id" FROM "notification" ORDER BY "id"`,
    );
    expect(notifications.rows).toEqual([
      { id: "note-kept", source_agent_session_id: "session-kept" },
      { id: "note-none", source_agent_session_id: null },
    ]);
  });

  it("records only the deleted Sessions' storage prefixes for cleanup", async () => {
    const { rows } = await pg.query<{ prefix: string }>(
      `SELECT "prefix" FROM "stored_file_cleanup" ORDER BY "prefix"`,
    );
    expect(rows).toEqual([
      { prefix: "org-1/ws-1/session-gone/" },
      { prefix: "org-1/ws-1/session-none/" },
      { prefix: "org-1/ws-1/session-trigger/" },
    ]);
  });

  it("requires every Session to name an existing Agent", async () => {
    await expect(
      pg.exec(`
        INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
          VALUES ('session-null', 'ws-1', NULL);
      `),
    ).rejects.toThrow(/agent_id/);
    await expect(
      pg.exec(`
        INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
          VALUES ('session-missing', 'ws-1', 'missing');
      `),
    ).rejects.toThrow(/agent_session_agent_id_agent_id_fk/);
  });
});
