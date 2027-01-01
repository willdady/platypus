import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import pg from "pg";
import {
  createScratchPostgres,
  type ScratchPostgres,
} from "../db/postgres.test-fixtures.ts";
import { useTempDiskStorage } from "../test-utils.ts";

// why: test-setup installs the fake db; this test needs the real pool
vi.unmock("../index.ts");

type LifecycleModule = typeof import("./agent-session-run-lifecycle.ts");
type BackendModule = typeof import("../index.ts");
type SinkModule = typeof import("../runs/sinks/agent-session-sink.ts");

let scratch: ScratchPostgres;
let pool: BackendModule["pool"];
let holder: pg.Client;
let watcher: pg.Client;
let recoverStuckAgentSessions: LifecycleModule["recoverStuckAgentSessions"];
let app: (typeof import("../server.ts"))["default"];
let mockSession: (typeof import("../test-utils.ts"))["mockSession"];
let AgentSessionSink: SinkModule["AgentSessionSink"];
let ready = false;

const ORG = "org-1";
const WORKSPACE = "ws-1";
const OWNER = "u1";
const BASE = `/organizations/${ORG}/workspaces/${WORKSPACE}/sessions`;

beforeAll(async () => {
  scratch = await createScratchPostgres("task_recovery_race");
  process.env.DATABASE_URL = scratch.url;
  useTempDiskStorage();
  ({ recoverStuckAgentSessions } =
    await import("./agent-session-run-lifecycle.ts"));
  ({ default: app } = await import("../server.ts"));
  ({ mockSession } = await import("../test-utils.ts"));
  ({ AgentSessionSink } = await import("../runs/sinks/agent-session-sink.ts"));
  ({ pool } = await import("../index.ts"));
  holder = new pg.Client({ connectionString: scratch.url });
  watcher = new pg.Client({ connectionString: scratch.url });
  await holder.connect();
  await watcher.connect();
  ready = true;
});

afterAll(async () => {
  if (!ready) return;
  await pool.end();
  await holder.end();
  await watcher.end();
  await scratch.drop();
});

beforeEach(async () => {
  await holder.query(`
    UPDATE "agent_session" SET "active_leaf_id" = NULL;
    DELETE FROM "agent_session_inbox";
    DELETE FROM "agent_session_message";
    DELETE FROM "agent_session";
    DELETE FROM "trigger";
    DELETE FROM "agent";
    DELETE FROM "provider";
    DELETE FROM "workspace";
    DELETE FROM "organization";
    DELETE FROM "user";
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('${OWNER}', 'Olive', 'olive@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('${ORG}', 'Acme');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role")
      VALUES ('m1', '${ORG}', '${OWNER}', 'member');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('${WORKSPACE}', '${ORG}', '${OWNER}', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', '${ORG}', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || '${WORKSPACE}', '${WORKSPACE}', 'provider', 'p1');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "sub_agent_ids", "avatar_color")
      VALUES ('parent-agent', '${WORKSPACE}', 'p1', 'Parent', 'Helps', 'm', '["child-agent"]', 0),
             ('child-agent', '${WORKSPACE}', 'p1', 'Child', 'Works', 'm', '[]', 0);
    INSERT INTO "agent_session"
      ("id", "workspace_id", "agent_id", "status", "run_heartbeat_at")
      VALUES ('parent', '${WORKSPACE}', 'parent-agent', 'succeeded', now());
    INSERT INTO "agent_session"
      ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id",
       "run_claim", "run_heartbeat_at")
      VALUES ('task', '${WORKSPACE}', 'child-agent', 'running', 'parent',
              'dead-claim', now() - interval '10 minutes');
    INSERT INTO "agent_session_message"
      ("agent_session_id", "id", "parent_id", "role", "parts")
      VALUES ('task', 'task-user', NULL, 'user', '[{"type":"text","text":"Go"}]'::jsonb),
             ('task', 'task-reply', 'task-user', 'assistant',
              '[{"type":"text","text":"partial before crash"}]'::jsonb);
    UPDATE "agent_session" SET "active_leaf_id" = 'task-reply' WHERE "id" = 'task';
    INSERT INTO "agent_session_turn"
      ("id", "agent_session_id", "message_id", "requested_by", "parent_agent_session_id", "parent_tool_call_id", "causing_agent_ids", "status", "started_at")
      VALUES ('dead-claim', 'task', 'task-user', 'agent', 'parent', 'call-1', '[]', 'running', now());
  `);
  mockSession({
    id: OWNER,
    name: "Olive",
    email: "olive@example.com",
    role: "user",
  });
});

const waitForLockWaiters = async (count: number): Promise<void> => {
  await vi.waitFor(
    async () => {
      const { rows } = await watcher.query<{ count: number }>(`
        SELECT count(*)::int AS count FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock'
      `);
      expect(rows[0]?.count ?? 0).toBeGreaterThanOrEqual(count);
    },
    { timeout: 10_000, interval: 10 },
  );
};

const setup = async () => {
  await holder.query("BEGIN");
  await holder.query(
    `SELECT "id" FROM "workspace" WHERE "id" = '${WORKSPACE}' FOR UPDATE`,
  );
};

describe("Task recovery races", () => {
  it("runs two recovery sweeps racing on the same Task and saves exactly one result", async () => {
    await setup();
    let sweeps: Promise<void> | undefined;
    try {
      sweeps = Promise.all([
        recoverStuckAgentSessions(),
        recoverStuckAgentSessions(),
      ]).then(() => undefined);
      await waitForLockWaiters(2);
    } finally {
      await holder.query("COMMIT");
    }
    await maybeAwait(sweeps);

    const task = await watcher.query<{ status: string }>(
      `SELECT "status" FROM "agent_session" WHERE "id" = 'task'`,
    );
    expect(task.rows[0]?.status).toBe("failed");
    const inbox = await watcher.query<{
      outcome: string | null;
      text: string;
    }>(
      `SELECT "task_outcome" AS outcome, "parts"->0->>'text' AS text
       FROM "agent_session_inbox"
       WHERE "agent_session_id" = 'parent'`,
    );
    expect(inbox.rows).toHaveLength(1);
    expect(inbox.rows[0]?.outcome).toBe("failed");
    expect(inbox.rows[0]?.text).toContain(
      "The task was cut off because Platypus restarted. Delegate it again if it is still needed.",
    );
    expect(inbox.rows[0]?.text).toContain("partial before crash");
  });

  it("makes a Task start racing a delete of its parent Session either fail to start or refuse the delete", async () => {
    await setup();
    const message = {
      id: "task-start-message",
      role: "user" as const,
      parts: [{ type: "text" as const, text: "Do it" }],
    };
    const sink = new AgentSessionSink({
      orgId: ORG,
      workspaceId: WORKSPACE,
      ownerId: OWNER,
      message,
      parentId: null,
      newAgentSession: {
        agentId: "child-agent",
        parentAgentSessionId: "parent",
      },
    });
    const settle = <T>(promise: Promise<T>) =>
      promise.then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      );
    type Settled = { ok: true; value: unknown } | { ok: false; error: unknown };
    let races: Promise<[Settled, Response]> | undefined;
    try {
      races = Promise.all([
        settle(
          sink.onStart({ runId: "task-new", messages: [message] }),
        ) as Promise<Settled>,
        app.request(`${BASE}/parent`, { method: "DELETE" }),
      ]);
      await waitForLockWaiters(2);
    } finally {
      await holder.query("COMMIT");
    }
    const [started, deletion] = await maybeAwait(races);

    if (deletion.status === 200) {
      expect(started.ok).toBe(false);
    } else {
      expect(deletion.status).toBe(409);
      expect(await deletion.json()).toEqual({
        error: "A task this Session delegated is still running",
      });
      expect(started.ok).toBe(true);
      const task = await watcher.query<{ status: string }>(
        `SELECT "status" FROM "agent_session" WHERE "id" = 'task-new'`,
      );
      expect(task.rows[0]?.status).toBe("running");
      await sink.onFinish({
        runId: "task-new",
        status: "cancelled",
        messages: [message],
        stats: {},
      });
    }
  });

  it("ends one Turn while the next asks for the same Session, without deadlocking or losing its result", async () => {
    const request = (id: string) => ({
      id,
      role: "user" as const,
      parts: [{ type: "text" as const, text: id }],
    });
    const turn = (id: string, isNew: boolean) =>
      new AgentSessionSink({
        orgId: ORG,
        workspaceId: WORKSPACE,
        ownerId: OWNER,
        message: request(id),
        parentId: null,
        agentId: "child-agent",
        turnOrigin: { messageId: id, parentToolCallId: `call-${id}` },
        ...(isNew
          ? {
              newAgentSession: {
                agentId: "child-agent",
                parentAgentSessionId: "parent",
              },
            }
          : {
              continues: {
                parentAgentSessionId: "parent",
                sentByThisReply: new Set(["first", "second"]),
              },
            }),
      });
    const first = turn("first", true);
    await first.onStart({ runId: "task-two", messages: [request("first")] });
    const second = turn("second", false);

    await holder.query("BEGIN");
    await holder.query(
      `SELECT "id" FROM "agent_session" WHERE "id" = 'parent' FOR UPDATE`,
    );
    let races: Promise<unknown> | undefined;
    try {
      const claim = second
        .onStart({ runId: "task-two", messages: [request("second")] })
        .then(
          () => "started",
          (error: Error) => error.message,
        );
      await waitForLockWaiters(1);
      const end = first.onFinish({
        runId: "task-two",
        status: "succeeded",
        messages: [request("first")],
        stats: {},
      });
      races = Promise.all([claim, end]);
      await waitForLockWaiters(2);
    } finally {
      await holder.query("COMMIT");
    }
    const [claimed] = (await maybeAwait(races)) as [string, void];
    if (claimed === "started") {
      await second.onFinish({
        runId: "task-two",
        status: "succeeded",
        messages: [request("second")],
        stats: {},
      });
    } else {
      const { AGENT_SESSION_BUSY_MESSAGE } =
        await import("./agent-session-messages.ts");
      expect(claimed).toBe(AGENT_SESSION_BUSY_MESSAGE);
    }

    const { rows } = await watcher.query<{ asked: string }>(
      `SELECT "task_requests"->0->>'text' AS asked FROM "agent_session_inbox"
       WHERE "task_agent_session_id" = 'task-two' ORDER BY "position"`,
    );
    expect(rows.map(({ asked }) => asked)).toEqual(
      claimed === "started" ? ["first", "second"] : ["first"],
    );
    const ended = await watcher.query<{ status: string }>(
      `SELECT "status" FROM "agent_session_turn" WHERE "agent_session_id" = 'task-two'`,
    );
    expect(ended.rows.every(({ status }) => status === "succeeded")).toBe(true);
  });

  it("runs a recovery sweep racing a delete of the parent Session without deadlocking", async () => {
    await setup();
    let races: Promise<unknown> | undefined;
    try {
      races = Promise.all([
        recoverStuckAgentSessions(),
        app.request(`${BASE}/parent`, { method: "DELETE" }),
      ]);
      await waitForLockWaiters(2);
    } finally {
      await holder.query("COMMIT");
    }
    const [, deletion] = (await maybeAwait(races)) as [void, Response];
    expect(deletion.status).toBe(200);
    expect(await deletion.json()).toEqual({ message: "Session deleted" });

    const sessions = await watcher.query<{ id: string }>(
      `SELECT "id" FROM "agent_session" WHERE "id" IN ('parent', 'task')`,
    );
    expect(sessions.rows).toEqual([]);
    const inbox = await watcher.query<{ id: string }>(
      `SELECT "id" FROM "agent_session_inbox"`,
    );
    expect(inbox.rows).toEqual([]);
  });
});

const maybeAwait = async <T>(value: Promise<T> | undefined): Promise<T> => {
  if (!value) throw new Error("The race did not start");
  return value;
};
