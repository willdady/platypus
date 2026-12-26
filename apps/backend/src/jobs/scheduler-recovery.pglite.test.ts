import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { mockLogger } from "../test-setup.ts";

const { holder, mockTurnEnded } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  mockTurnEnded: vi.fn(),
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("../services/a2a-task-lifecycle.ts", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../services/a2a-task-lifecycle.ts")
  >()),
  turnEnded: mockTurnEnded,
}));

const { recoverStuckAgentSessions } = await import("./scheduler.ts");

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  await pg.exec(`
    DROP TRIGGER IF EXISTS "fail_task_result_insert" ON "agent_session_inbox";
    DROP FUNCTION IF EXISTS "fail_task_result_insert"();
    DELETE FROM "a2a_task";
    DELETE FROM "agent_session_inbox";
    DELETE FROM "agent_session_message";
    UPDATE "agent_session" SET "active_leaf_id" = NULL;
    DELETE FROM "agent_session";
    DELETE FROM "agent";
    DELETE FROM "provider";
    DELETE FROM "workspace";
    DELETE FROM "organization";
    DELETE FROM "user";

    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Olive', 'olive@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-a', 'org-1', 'u1', 'First'),
             ('ws-b', 'org-1', 'u1', 'Second');
    INSERT INTO "provider"
      ("id", "workspace_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p-a', 'ws-a', 'A', 'openai', 'k', 'm', '[]'),
             ('p-b', 'ws-b', 'B', 'openai', 'k', 'm', '[]');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-a', 'ws-a', 'p-a', 'A', 'Helps', 'm'),
             ('agent-b', 'ws-b', 'p-b', 'B', 'Helps', 'm');

    INSERT INTO "agent_session"
      ("id", "workspace_id", "agent_id", "status")
      VALUES ('parent-a', 'ws-a', 'agent-a', 'succeeded');
    INSERT INTO "agent_session"
      ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id",
       "run_claim", "run_heartbeat_at")
      VALUES ('task-a', 'ws-a', 'agent-a', 'running', 'parent-a',
              'dead-a', now() - interval '10 minutes');

    INSERT INTO "agent_session"
      ("id", "workspace_id", "agent_id", "status", "a2a_endpoint_id",
       "run_claim", "run_heartbeat_at")
      VALUES ('a2a-b', 'ws-b', 'agent-b', 'running', 'ep-b',
              'dead-b', now() - interval '10 minutes');
    INSERT INTO "agent_session_message"
      ("agent_session_id", "id", "parent_id", "role", "parts")
      VALUES ('a2a-b', 'msg-b', NULL, 'user', '[{"type":"text","text":"Hi"}]'::jsonb);
    UPDATE "agent_session" SET "active_leaf_id" = 'msg-b' WHERE "id" = 'a2a-b';
    INSERT INTO "a2a_task" ("id", "agent_session_id", "message_id")
      VALUES ('task-b', 'a2a-b', 'msg-b');

    CREATE FUNCTION "fail_task_result_insert"() RETURNS trigger AS $$
    BEGIN
      IF (NEW."kind" = 'task_result') THEN
        RAISE EXCEPTION 'task result insert failed';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
    CREATE TRIGGER "fail_task_result_insert"
      BEFORE INSERT ON "agent_session_inbox"
      FOR EACH ROW EXECUTE FUNCTION "fail_task_result_insert"();
  `);
});

describe("recoverStuckAgentSessions across Workspaces", () => {
  it("logs a failed Workspace and still recovers and ends the next Workspace's Sessions", async () => {
    await expect(recoverStuckAgentSessions()).resolves.toBeUndefined();

    const sessions = await pg.query<{ id: string; status: string }>(
      `SELECT "id", "status" FROM "agent_session"
       WHERE "id" IN ('task-a', 'a2a-b') ORDER BY "id"`,
    );
    expect(sessions.rows).toEqual([
      { id: "a2a-b", status: "failed" },
      { id: "task-a", status: "running" },
    ]);
    expect(mockTurnEnded).toHaveBeenCalledExactlyOnceWith({
      agentSessionId: "a2a-b",
      turnId: "msg-b",
      status: "failed",
    });
    const logged = vi
      .mocked(mockLogger.error)
      .mock.calls.find(
        (call) => call[1] === "Failed to recover a Workspace's stuck Sessions",
      );
    const payload = logged?.[0] as
      { workspaceId?: unknown; error?: unknown } | undefined;
    expect(payload).toMatchObject({ workspaceId: "ws-a" });
    expect(String(payload?.error)).toContain("Failed query: insert into");
  });
});
