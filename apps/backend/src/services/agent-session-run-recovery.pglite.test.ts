import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { eq } from "drizzle-orm";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { agentSession } from "../db/schema.ts";
import { mockLogger } from "../test-setup.ts";

const { holder, leafLookup, mockTurnEnded } = vi.hoisted(() => ({
  leafLookup: { before: undefined as ((id: string) => unknown) | undefined },
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  mockTurnEnded: vi.fn(),
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("./a2a-task-state.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./a2a-task-state.ts")>();
  return {
    ...actual,
    turnIdForLeaf: async (...args: Parameters<typeof actual.turnIdForLeaf>) => {
      await leafLookup.before?.(args[1]);
      return actual.turnIdForLeaf(...args);
    },
  };
});

vi.mock("./a2a-task-lifecycle.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./a2a-task-lifecycle.ts")>()),
  turnEnded: mockTurnEnded,
}));

const { recoverStuckAgentSessions } =
  await import("./agent-session-run-lifecycle.ts");

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  leafLookup.before = undefined;
  await pg.exec(`
    DROP TRIGGER IF EXISTS "fail_task_result_insert" ON "agent_session_inbox";
    DROP FUNCTION IF EXISTS "fail_task_result_insert"();
    DELETE FROM "a2a_task";
    DELETE FROM "agent_session_inbox";
    UPDATE "agent_session" SET "active_leaf_id" = NULL;
    DELETE FROM "agent_session_message";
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
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p-a', 'org-1', 'A', 'openai', 'k', 'm', '[]'),
             ('p-b', 'org-1', 'B', 'openai', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-a' || '-' || 'ws-a', 'ws-a', 'provider', 'p-a'),
             ('att-' || 'p-b' || '-' || 'ws-b', 'ws-b', 'provider', 'p-b');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-a', 'ws-a', 'p-a', 'A', 'Helps', 'm', 0),
             ('agent-b', 'ws-b', 'p-b', 'B', 'Helps', 'm', 0);

    INSERT INTO "agent_session"
      ("id", "workspace_id", "agent_id", "status")
      VALUES ('parent-a', 'ws-a', 'agent-a', 'succeeded');
    INSERT INTO "agent_session"
      ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id",
       "run_claim", "run_heartbeat_at")
      VALUES ('task-a', 'ws-a', 'agent-a', 'running', 'parent-a',
              'dead-a', now() - interval '10 minutes');
    INSERT INTO "agent_session_turn"
      ("id", "agent_session_id", "requested_by", "parent_agent_session_id", "causing_agent_ids", "status", "started_at")
      VALUES ('dead-a', 'task-a', 'agent', 'parent-a', '[]', 'running', now());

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

describe("recoverStuckAgentSessions for one Session", () => {
  const session = async (id: string) =>
    (
      await holder
        .db!.select()
        .from(agentSession)
        .where(eq(agentSession.id, id))
    )[0];
  const sql = (text: string) => pg.exec(text);

  beforeEach(() => sql(`DELETE FROM "agent_session" WHERE "id" = 'task-a'`));

  it("fails a silent run, clears its claim, and warns once", async () => {
    await recoverStuckAgentSessions();

    expect(await session("a2a-b")).toMatchObject({
      status: "failed",
      runClaim: null,
    });
    expect(mockLogger.warn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ count: 1 }),
      expect.stringContaining("orphaned Sessions"),
    );
  });

  it.each([
    ["a run that beat 45 seconds ago", "running", "45 seconds"],
    ["a Session that already ended", "succeeded", "10 minutes"],
  ])("leaves %s alone, and says nothing", async (_name, status, age) => {
    await sql(`UPDATE "agent_session" SET "status" = '${status}',
      "run_heartbeat_at" = now() - interval '${age}' WHERE "id" = 'a2a-b'`);

    await recoverStuckAgentSessions();

    expect(await session("a2a-b")).toMatchObject({
      status,
      runClaim: "dead-b",
    });
    expect(mockTurnEnded).not.toHaveBeenCalled();
    expect(mockLogger.warn).not.toHaveBeenCalled();
  });

  it("spares a Session that a new turn takes just before recovery fails it", async () => {
    const base = holder.db!;
    const transaction = base.transaction.bind(base);
    const spy = vi
      .spyOn(base, "transaction")
      .mockImplementationOnce(async (work, config) => {
        await sql(`UPDATE "agent_session" SET "run_claim" = 'live-b',
          "run_heartbeat_at" = now() WHERE "id" = 'a2a-b'`);
        return transaction(work, config);
      });
    try {
      await recoverStuckAgentSessions();
    } finally {
      spy.mockRestore();
    }

    expect(await session("a2a-b")).toMatchObject({
      status: "running",
      runClaim: "live-b",
    });
    expect(mockTurnEnded).not.toHaveBeenCalled();
  });

  it("does not wait out a long per-run timeout", async () => {
    vi.stubEnv("CHAT_PER_RUN_TIMEOUT_MS", String(2 * 60 * 60 * 1000));
    try {
      await recoverStuckAgentSessions();
    } finally {
      vi.unstubAllEnvs();
    }

    expect((await session("a2a-b")).status).toBe("failed");
  });

  it("ends the turn a partial reply answers", async () => {
    await sql(`
      INSERT INTO "agent_session_message"
        ("agent_session_id", "id", "parent_id", "role", "parts")
        VALUES ('a2a-b', 'reply-b', 'msg-b', 'assistant', '[]'::jsonb);
      UPDATE "agent_session" SET "active_leaf_id" = 'reply-b' WHERE "id" = 'a2a-b';
    `);

    await recoverStuckAgentSessions();

    expect(mockTurnEnded).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ turnId: "msg-b" }),
    );
  });

  it("ends the turn it failed, not a newer turn that has since taken the Session", async () => {
    leafLookup.before = () =>
      sql(`
        INSERT INTO "agent_session_message"
          ("agent_session_id", "id", "parent_id", "role", "parts")
          VALUES ('a2a-b', 'msg-new', 'msg-b', 'user', '[]'::jsonb);
        UPDATE "agent_session" SET "status" = 'running', "active_leaf_id" = 'msg-new'
          WHERE "id" = 'a2a-b';
      `);

    await recoverStuckAgentSessions();

    expect(mockTurnEnded).toHaveBeenCalledExactlyOnceWith({
      agentSessionId: "a2a-b",
      turnId: "msg-b",
      status: "failed",
    });
  });

  it("still ends the other Sessions' turns when one turn cannot be found", async () => {
    await sql(`
      INSERT INTO "agent_session"
        ("id", "workspace_id", "agent_id", "status", "a2a_endpoint_id",
         "run_claim", "run_heartbeat_at")
        VALUES ('a2a-a', 'ws-a', 'agent-a', 'running', 'ep-a',
                'dead-a', now() - interval '10 minutes');
      INSERT INTO "agent_session_message"
        ("agent_session_id", "id", "parent_id", "role", "parts")
        VALUES ('a2a-a', 'msg-a', NULL, 'user', '[]'::jsonb);
      UPDATE "agent_session" SET "active_leaf_id" = 'msg-a' WHERE "id" = 'a2a-a';
      INSERT INTO "a2a_task" ("id", "agent_session_id", "message_id")
        VALUES ('task-a', 'a2a-a', 'msg-a');
    `);
    // why: the first lookup fails, so stopping there would lose the second
    const lookedUp: string[] = [];
    leafLookup.before = (agentSessionId) => {
      lookedUp.push(agentSessionId);
      if (lookedUp.length === 1) throw new Error("db down");
    };

    await recoverStuckAgentSessions();

    expect(mockTurnEnded).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ agentSessionId: lookedUp[1] }),
    );
    expect(mockLogger.error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ agentSessionId: lookedUp[0] }),
      expect.any(String),
    );
  });
});
