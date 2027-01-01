import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";

const { holder } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

const { default: app } = await import("../server.ts");
const { mockNoSession, mockSession } = await import("../test-utils.ts");

const url = "/organizations/org-1/workspaces/ws-1/memory";
const OLD = "'2026-01-01 00:00:00'::timestamp";

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  mockSession({ id: "user-1", role: "user" });
  await pg.exec(`
    DELETE FROM "user_fact";
    DELETE FROM "agent_session";
    DELETE FROM "agent_session_message";
    DELETE FROM "agent_session_recap";
    DELETE FROM "trigger_run";
    DELETE FROM "trigger";
    DELETE FROM "agent";
    DELETE FROM "provider";
    DELETE FROM "workspace";
    DELETE FROM "organization_member";
    DELETE FROM "organization";
    DELETE FROM "user";
  `);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('user-1', 'Jane', 'jane@example.com', true, now(), now()),
             ('user-2', 'Admin', 'admin@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role")
      VALUES ('m1', 'org-1', 'user-1', 'admin'),
             ('m2', 'org-1', 'user-2', 'admin');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'user-1', 'Support'),
             ('ws-2', 'org-1', 'user-1', 'Other');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p-shared', 'org-1', 'Shared', 'OpenAI', 'k', '[]', 'model-x'),
             ('p-local', 'org-1', 'Local', 'OpenAI', 'k', '[]', 'model-x');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-local' || '-' || 'ws-1', 'ws-1', 'provider', 'p-local');
    INSERT INTO "agent"
      ("id", "organization_id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-shared', 'org-1', NULL, 'p-shared', 'Shared Agent', 'Helps', 'model-x', 0);
    INSERT INTO "agent_session"
      ("id", "workspace_id", "agent_id", "status", "active_leaf_id",
       "memory_snapshot", "memory_claim", "memory_claimed_at",
       "memory_extraction_status", "memory_attempts", "last_memory_processed_at",
       "memory_cursor_id", "last_turn_at", "run_claim", "updated_at")
      VALUES
        ('s-main', 'ws-1', 'agent-shared', 'succeeded', NULL,
         '{"facts":[],"recaps":[]}', 'token-1', now(),
         'processing', 2, ${OLD}, NULL, ${OLD}, 'run-1', ${OLD}),
        ('s-a2a', 'ws-1', 'agent-shared', 'succeeded', NULL,
         '{"facts":[],"recaps":[]}', 'token-2', now(),
         'processing', 1, ${OLD}, NULL, ${OLD}, 'run-2', ${OLD}),
        ('s-trigger', 'ws-1', 'agent-shared', 'succeeded', NULL,
         '{"facts":[],"recaps":[]}', 'token-3', now(),
         'processing', 1, ${OLD}, NULL, ${OLD}, 'run-3', ${OLD}),
        ('s-other', 'ws-2', 'agent-shared', 'succeeded', NULL,
         '{"facts":[],"recaps":[]}', 'token-4', now(),
         'processing', 1, ${OLD}, NULL, ${OLD}, 'run-4', ${OLD});
    UPDATE "agent_session"
      SET "a2a_endpoint_id" = 'ep-1', "a2a_client_name" = 'Client'
      WHERE "id" = 's-a2a';
    INSERT INTO "trigger"
      ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('t1', 'ws-1', 'agent-shared', 'cron', 'Nightly', 'Run', '{}'::jsonb);
    INSERT INTO "trigger_run" ("id", "trigger_id", "status")
      VALUES ('tr1', 't1', 'success');
    UPDATE "agent_session" SET "trigger_run_id" = 'tr1' WHERE "id" = 's-trigger';
    INSERT INTO "agent_session_message"
      ("agent_session_id", "id", "parent_id", "role", "parts", "created_at", "memory_excluded")
      VALUES
        ('s-main', 'm1', NULL, 'user', '[{"type":"text","text":"hello"}]'::jsonb, ${OLD}, false),
        ('s-main', 'm2', 'm1', 'assistant', '[{"type":"text","text":"hi"}]'::jsonb, ${OLD}, false),
        ('s-a2a', 'a1', NULL, 'user', '[{"type":"text","text":"from client"}]'::jsonb, ${OLD}, false),
        ('s-trigger', 't-m1', NULL, 'user', '[{"type":"text","text":"nightly"}]'::jsonb, ${OLD}, false),
        ('s-other', 'o1', NULL, 'user', '[{"type":"text","text":"other"}]'::jsonb, ${OLD}, false);
    UPDATE "agent_session" SET "active_leaf_id" = 'm2', "memory_cursor_id" = 'm1' WHERE "id" = 's-main';
    UPDATE "agent_session" SET "active_leaf_id" = 'a1', "memory_cursor_id" = 'a1' WHERE "id" = 's-a2a';
    UPDATE "agent_session" SET "active_leaf_id" = 't-m1', "memory_cursor_id" = 't-m1' WHERE "id" = 's-trigger';
    UPDATE "agent_session" SET "active_leaf_id" = 'o1', "memory_cursor_id" = 'o1' WHERE "id" = 's-other';
    INSERT INTO "agent_session_recap"
      ("agent_session_id", "recap", "covered_messages", "embedding")
      VALUES
        ('s-main', 'Main recap', '[]'::jsonb, '[1,2]'::vector),
        ('s-a2a', 'A2A recap', '[]'::jsonb, NULL),
        ('s-trigger', 'Trigger recap', '[]'::jsonb, NULL),
        ('s-other', 'Other recap', '[]'::jsonb, NULL);
    INSERT INTO "user_fact"
      ("id", "workspace_id", "text", "author", "agent_session_id")
      VALUES
        ('fact-1', 'ws-1', 'Prefers concise answers', 'user', NULL),
        ('fact-2', 'ws-1', 'Works on invoices', 'agent', 's-main'),
        ('fact-other', 'ws-2', 'Other fact', 'user', NULL);
  `);
});

const rows = async <T>(query: string, params?: unknown[]) =>
  (await pg.query<T>(query, params)).rows;

describe("DELETE Workspace memory", () => {
  it("deletes the Workspace's facts and recaps and excludes its old messages and snapshots", async () => {
    const res = await app.request(url, { method: "DELETE" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ message: "Memory deleted" });

    expect(
      await rows(`SELECT "id" FROM "user_fact" WHERE "workspace_id" = 'ws-1'`),
    ).toEqual([]);
    expect(
      await rows(
        `SELECT "id", "text" FROM "user_fact" WHERE "workspace_id" = 'ws-2'`,
      ),
    ).toEqual([{ id: "fact-other", text: "Other fact" }]);

    expect(
      await rows(
        `SELECT r."agent_session_id"
           FROM "agent_session_recap" r
           JOIN "agent_session" s ON s."id" = r."agent_session_id"
          WHERE s."workspace_id" = 'ws-1'`,
      ),
    ).toEqual([]);
    expect(
      await rows(
        `SELECT "recap" FROM "agent_session_recap" WHERE "agent_session_id" = 's-other'`,
      ),
    ).toEqual([{ recap: "Other recap" }]);

    expect(
      await rows(
        `SELECT "id", "memory_excluded"
           FROM "agent_session_message"
          ORDER BY "agent_session_id", "id"`,
      ),
    ).toEqual([
      { id: "a1", memory_excluded: true },
      { id: "m1", memory_excluded: true },
      { id: "m2", memory_excluded: true },
      { id: "o1", memory_excluded: false },
      { id: "t-m1", memory_excluded: true },
    ]);

    const [main] = await rows<{
      memory_snapshot: string | null;
      memory_claim: string | null;
      memory_claimed_at: Date | null;
      memory_extraction_status: string;
      memory_attempts: number;
      processed_after_old: boolean;
      cursor_is_leaf: boolean;
      unchanged: boolean;
    }>(
      `SELECT "memory_snapshot", "memory_claim", "memory_claimed_at",
              "memory_extraction_status", "memory_attempts",
              "last_memory_processed_at" > ${OLD} AS processed_after_old,
              "memory_cursor_id" IS NOT DISTINCT FROM "active_leaf_id" AS cursor_is_leaf,
              ("updated_at" = ${OLD}
                AND "last_turn_at" = ${OLD}
                AND "status" = 'succeeded'
                AND "run_claim" = 'run-1') AS unchanged
         FROM "agent_session" WHERE "id" = 's-main'`,
    );
    expect(main).toEqual({
      memory_snapshot: null,
      memory_claim: null,
      memory_claimed_at: null,
      memory_extraction_status: "completed",
      memory_attempts: 0,
      processed_after_old: true,
      cursor_is_leaf: true,
      unchanged: true,
    });

    for (const id of ["s-a2a", "s-trigger"]) {
      const [session] = await rows<{
        memory_snapshot: string | null;
        memory_claim: string | null;
        memory_extraction_status: string;
        memory_attempts: number;
        cursor_is_leaf: boolean;
      }>(
        `SELECT "memory_snapshot", "memory_claim", "memory_extraction_status",
                "memory_attempts",
                "memory_cursor_id" IS NOT DISTINCT FROM "active_leaf_id" AS cursor_is_leaf
           FROM "agent_session" WHERE "id" = $1`,
        [id],
      );
      expect(session).toEqual({
        memory_snapshot: null,
        memory_claim: null,
        memory_extraction_status: "completed",
        memory_attempts: 0,
        cursor_is_leaf: true,
      });
    }

    expect(
      await rows(
        `SELECT "memory_snapshot", "memory_claim", "memory_extraction_status",
                "memory_attempts"
           FROM "agent_session" WHERE "id" = 's-other'`,
      ),
    ).toEqual([
      {
        memory_snapshot: '{"facts":[],"recaps":[]}',
        memory_claim: "token-4",
        memory_extraction_status: "processing",
        memory_attempts: 1,
      },
    ]);

    expect(
      await rows(
        `SELECT "id", "parts", "deleted_at", "memory_facts_read_at"
           FROM "agent_session_message"
          WHERE "agent_session_id" IN ('s-main', 's-a2a', 's-trigger')
          ORDER BY "agent_session_id", "id"`,
      ),
    ).toEqual([
      {
        id: "a1",
        parts: [{ type: "text", text: "from client" }],
        deleted_at: null,
        memory_facts_read_at: null,
      },
      {
        id: "m1",
        parts: [{ type: "text", text: "hello" }],
        deleted_at: null,
        memory_facts_read_at: null,
      },
      {
        id: "m2",
        parts: [{ type: "text", text: "hi" }],
        deleted_at: null,
        memory_facts_read_at: null,
      },
      {
        id: "t-m1",
        parts: [{ type: "text", text: "nightly" }],
        deleted_at: null,
        memory_facts_read_at: null,
      },
    ]);
  });

  it("works with Memory off and turning Memory on afterwards rebuilds nothing", async () => {
    await pg.exec(
      `UPDATE "workspace" SET "memory_extraction_provider_id" = NULL WHERE "id" = 'ws-1'`,
    );

    expect((await app.request(url, { method: "DELETE" })).status).toBe(200);

    const res = await app.request("/organizations/org-1/workspaces/ws-1", {
      method: "PUT",
      body: JSON.stringify({
        name: "Support",
        memoryExtractionProviderId: "p-local",
      }),
      headers: { "Content-Type": "application/json" },
    });
    expect(res.status).toBe(200);

    expect(
      await rows(`SELECT "id" FROM "user_fact" WHERE "workspace_id" = 'ws-1'`),
    ).toEqual([]);
    expect(
      await rows(
        `SELECT r."agent_session_id" FROM "agent_session_recap" r
           JOIN "agent_session" s ON s."id" = r."agent_session_id"
          WHERE s."workspace_id" = 'ws-1'`,
      ),
    ).toEqual([]);
    expect(
      await rows(
        `SELECT DISTINCT "memory_excluded" FROM "agent_session_message"
          WHERE "agent_session_id" IN ('s-main', 's-a2a', 's-trigger')`,
      ),
    ).toEqual([{ memory_excluded: true }]);
  });

  it("refuses an Org Admin who is not the Workspace Owner", async () => {
    mockSession({ id: "user-2", role: "user" });

    const res = await app.request(url, { method: "DELETE" });

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: "Only the workspace owner can perform this action",
    });
    expect(
      await rows(
        `SELECT count(*)::int AS count FROM "user_fact" WHERE "workspace_id" = 'ws-1'`,
      ),
    ).toEqual([{ count: 2 }]);
    expect(
      await rows(
        `SELECT count(*)::int AS count FROM "agent_session_recap"
          WHERE "agent_session_id" IN ('s-main', 's-a2a', 's-trigger')`,
      ),
    ).toEqual([{ count: 3 }]);
    expect(
      await rows(
        `SELECT DISTINCT "memory_excluded" FROM "agent_session_message"
          WHERE "agent_session_id" IN ('s-main', 's-a2a', 's-trigger')`,
      ),
    ).toEqual([{ memory_excluded: false }]);
  });

  it("requires sign-in", async () => {
    mockNoSession();

    const res = await app.request(url, { method: "DELETE" });

    expect(res.status).toBe(401);
  });
});
