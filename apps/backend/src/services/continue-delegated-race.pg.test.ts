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

// why: test-setup installs the fake db; this test needs the real pool
vi.unmock("../index.ts");
vi.unmock("../auth.ts");

type Outcome = "blocked" | "ran" | "failed";
type SinkModule = typeof import("../runs/sinks/agent-session-sink.ts");
type BackendModule = typeof import("../index.ts");

const orgId = "org-1";
const workspaceId = "ws-1";

let scratch: ScratchPostgres;
let pool: BackendModule["pool"];
let holder: pg.Client;
let watcher: pg.Client;
let AgentSessionSink: SinkModule["AgentSessionSink"];
let ready = false;

beforeAll(async () => {
  scratch = await createScratchPostgres("continue_delegated_race");
  process.env.DATABASE_URL = scratch.url;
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
    DELETE FROM "agent_session_message";
    DELETE FROM "agent_session";
    DELETE FROM "attachment";
    DELETE FROM "trigger";
    DELETE FROM "agent";
    DELETE FROM "provider";
    DELETE FROM "workspace";
    DELETE FROM "organization";
    DELETE FROM "user";
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('${orgId}', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('${workspaceId}', '${orgId}', 'u1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', '${orgId}', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || '${workspaceId}', '${workspaceId}', 'provider', 'p1');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "sub_agent_ids", "avatar_color")
      VALUES ('child', '${workspaceId}', 'p1', 'Child', 'Works', 'm', '[]', 0),
             ('parent', '${workspaceId}', 'p1', 'Parent', 'Asks', 'm', '["child"]', 0);
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "status", "run_claim", "run_heartbeat_at")
      VALUES ('asking', '${workspaceId}', 'parent', 'running', 'asking-turn', now());
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "parent_agent_session_id", "status")
      VALUES ('task', '${workspaceId}', 'child', 'asking', 'succeeded');
    INSERT INTO "agent_session_message" ("id", "agent_session_id", "role", "parts", "metadata")
      VALUES ('reply', 'asking', 'assistant', '[]', '{"delegatedSessions":{"call-1":"task"}}'),
             ('side', 'asking', 'assistant', '[]', NULL),
             ('done', 'task', 'assistant', '[]', NULL);
    UPDATE "agent_session" SET "active_leaf_id" = 'reply' WHERE "id" = 'asking';
    UPDATE "agent_session" SET "active_leaf_id" = 'done' WHERE "id" = 'task';
    INSERT INTO "agent_session_turn" ("id", "agent_session_id", "message_id", "requested_by", "parent_agent_session_id", "parent_tool_call_id", "causing_agent_ids", "status", "started_at", "ended_at")
      VALUES ('first', 'task', 'first-request', 'agent', 'asking', 'call-1', '[]', 'succeeded', now(), now());
  `);
});

const settle = <T>(promise: Promise<T>) =>
  promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );

// why: pg_stat_activity names the lock waiter, so a test that expects blocking fails if the operation runs instead
const waitForLockWait = async (call: Promise<unknown>): Promise<Outcome> => {
  let watching = true;
  const waitForWaiter = async (): Promise<Outcome> => {
    while (watching) {
      const { rows } = await watcher.query<{ count: number }>(`
        SELECT count(*)::int AS count FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock'
      `);
      if (rows[0].count > 0) return "blocked";
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return "ran";
  };
  try {
    return await Promise.race([
      call.then(
        () => "ran" as const,
        () => "failed" as const,
      ),
      waitForWaiter(),
    ]);
  } finally {
    watching = false;
  }
};

const continueTask = (id: string, onClaimed?: () => Promise<void>) => {
  const message = {
    id,
    role: "user" as const,
    parts: [{ type: "text" as const, text: "More" }],
  };
  const sink = new AgentSessionSink({
    orgId,
    workspaceId,
    ownerId: "u1",
    message,
    parentId: "done",
    agentId: "child",
    turnId: id,
    continues: {
      parentAgentSessionId: "asking",
      parentTurnId: "asking-turn",
      sentByThisReply: new Set(["request-a", "request-b"]),
    },
    ...(onClaimed ? { onClaimed } : {}),
  });
  return {
    sink,
    claiming: sink.onStart({ runId: "task", messages: [message] }),
  };
};

const stop = (sink: InstanceType<SinkModule["AgentSessionSink"]>) =>
  sink.onFinish({
    runId: "task",
    status: "cancelled",
    messages: [],
    stats: {},
  });

const turnIds = async () =>
  (
    await watcher.query<{ message_id: string }>(
      `SELECT "message_id" FROM "agent_session_turn" WHERE "agent_session_id" = 'task' ORDER BY "started_at"`,
    )
  ).rows.map((row) => row.message_id);

describe("continuing a delegated Session at the same moment as something else", () => {
  it("lets one of two requests through, and the other is told that one runs so it can join it", async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const first = continueTask("request-a", async () => {
      entered.resolve();
      await release.promise;
    });
    await entered.promise;
    const second = continueTask("request-b");
    try {
      expect(await waitForLockWait(second.claiming)).toBe("blocked");
    } finally {
      release.resolve();
    }

    expect((await settle(first.claiming)).ok).toBe(true);
    const refused = await settle(second.claiming);
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      const { RunInProgressError } = await import("../runs/run-registry.ts");
      expect(refused.error).toBeInstanceOf(RunInProgressError);
    }
    expect(await turnIds()).toEqual(["first-request", "request-a"]);
    await stop(first.sink);
  });

  it("waits for a change to the parent's Active path, then is refused by it", async () => {
    await holder.query("BEGIN");
    let committed = false;
    try {
      await holder.query(
        `UPDATE "agent_session" SET "active_leaf_id" = 'side' WHERE "id" = 'asking'`,
      );
      const { claiming } = continueTask("request-a");
      expect(await waitForLockWait(claiming)).toBe("blocked");
      await holder.query("COMMIT");
      committed = true;

      const refused = await settle(claiming);
      expect(refused.ok).toBe(false);
      if (!refused.ok) {
        expect((refused.error as Error).message).toContain(
          "not part of this conversation",
        );
      }
    } finally {
      if (!committed) await holder.query("ROLLBACK").catch(() => {});
    }
    expect(await turnIds()).toEqual(["first-request"]);
  });

  it("holds back a change to the parent's Active path until it has claimed", async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const { sink, claiming } = continueTask("request-a", async () => {
      entered.resolve();
      await release.promise;
    });
    await entered.promise;
    const moving = holder.query(
      `UPDATE "agent_session" SET "active_leaf_id" = 'side' WHERE "id" = 'asking'`,
    );
    try {
      expect(await waitForLockWait(moving)).toBe("blocked");
    } finally {
      release.resolve();
    }
    expect((await settle(claiming)).ok).toBe(true);
    await moving;
    await stop(sink);
  });

  it("gives the last free place to only one of two tasks started together", async () => {
    await holder.query(`
      INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "parent_agent_session_id", "status", "run_heartbeat_at")
        SELECT 'busy-' || n, '${workspaceId}', 'child', 'asking', 'running', now()
        FROM generate_series(1, 9) AS n
    `);
    const startTask = (id: string, onClaimed?: () => Promise<void>) => {
      const message = {
        id: `${id}-request`,
        role: "user" as const,
        parts: [{ type: "text" as const, text: "Start" }],
      };
      const sink = new AgentSessionSink({
        orgId,
        workspaceId,
        ownerId: "u1",
        message,
        parentId: null,
        agentId: "child",
        turnId: message.id,
        newAgentSession: { agentId: "child", parentAgentSessionId: "asking" },
        ...(onClaimed ? { onClaimed } : {}),
      });
      return {
        sink,
        claiming: sink.onStart({ runId: id, messages: [message] }),
      };
    };
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const first = startTask("tenth", async () => {
      entered.resolve();
      await release.promise;
    });
    await entered.promise;
    const second = startTask("eleventh");
    try {
      expect(await waitForLockWait(second.claiming)).toBe("blocked");
    } finally {
      release.resolve();
    }

    expect((await settle(first.claiming)).ok).toBe(true);
    const refused = await settle(second.claiming);
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect((refused.error as Error).message).toContain(
        "the most allowed at once",
      );
    }
    await first.sink.onFinish({
      runId: "tenth",
      status: "cancelled",
      messages: [],
      stats: {},
    });
  });
});
