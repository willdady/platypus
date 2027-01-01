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
import { ConflictError } from "../errors.ts";

// why: test-setup installs the fake db; this test needs the real pool
vi.unmock("../index.ts");
vi.unmock("../auth.ts");

type Outcome = "blocked" | "ran" | "failed";
type AttachmentService = typeof import("./attachment.ts");
type SinkModule = typeof import("../runs/sinks/agent-session-sink.ts");
type BackendModule = typeof import("../index.ts");

const orgId = "org-1";
const workspaceId = "ws-1";

let scratch: ScratchPostgres;
let pool: BackendModule["pool"];
let holder: pg.Client;
let watcher: pg.Client;
let holderPid: number;
let watcherPid: number;
let detachResource: AttachmentService["detachResource"];
let AgentSessionSink: SinkModule["AgentSessionSink"];
let ready = false;

beforeAll(async () => {
  scratch = await createScratchPostgres("detach_turn_race");
  process.env.DATABASE_URL = scratch.url;
  ({ detachResource } = await import("./attachment.ts"));
  ({ AgentSessionSink } = await import("../runs/sinks/agent-session-sink.ts"));
  ({ pool } = await import("../index.ts"));
  holder = new pg.Client({ connectionString: scratch.url });
  watcher = new pg.Client({ connectionString: scratch.url });
  await holder.connect();
  await watcher.connect();
  holderPid = (
    await holder.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")
  ).rows[0].pid;
  watcherPid = (
    await watcher.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")
  ).rows[0].pid;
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
    INSERT INTO "agent" ("id", "organization_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', '${orgId}', 'p1', 'Helper', 'Helps', 'm', 0);
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-1', '${workspaceId}', 'agent', 'agent-1');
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

const message = {
  id: "u1",
  role: "user" as const,
  parts: [{ type: "text" as const, text: "Hi" }],
};

describe("detaching and claiming a turn at the same moment", () => {
  it("makes a turn wait while detach holds the Agent, then refuses it", async () => {
    await holder.query("BEGIN");
    let committed = false;
    try {
      await holder.query(
        `SELECT "id" FROM "workspace" WHERE "id" = '${workspaceId}' FOR UPDATE`,
      );
      await holder.query(
        `SELECT "id" FROM "agent" WHERE "id" = 'agent-1' FOR UPDATE`,
      );
      await holder.query(
        `DELETE FROM "attachment" WHERE "resource_id" = 'agent-1'`,
      );
      const sink = new AgentSessionSink({
        orgId,
        workspaceId,
        ownerId: "u1",
        message,
        parentId: null,
        agentId: "agent-1",
      });
      const claiming = sink.onStart({ runId: "chat-1", messages: [message] });

      expect(await waitForLockWait(claiming)).toBe("blocked");
      await holder.query("COMMIT");
      committed = true;

      const claimed = await settle(claiming);
      expect(claimed.ok).toBe(false);
      if (!claimed.ok) expect(claimed.error).toBeInstanceOf(ConflictError);
    } finally {
      if (!committed) await holder.query("ROLLBACK").catch(() => {});
    }

    const attachments = await watcher.query(
      `SELECT "id" FROM "attachment" WHERE "resource_id" = 'agent-1'`,
    );
    expect(attachments.rows).toEqual([]);
    const sessions = await watcher.query(
      `SELECT "status" FROM "agent_session"`,
    );
    expect(sessions.rows).toEqual([]);
  });

  it("makes detach wait while a turn holds the Agent, then refuses while it replies", async () => {
    let entered!: () => void;
    const enteredClaim = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const holdClaim = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sink = new AgentSessionSink({
      orgId,
      workspaceId,
      ownerId: "u1",
      message,
      parentId: null,
      agentId: "agent-1",
      onClaimed: async () => {
        entered();
        await holdClaim;
      },
    });
    const claiming = sink.onStart({ runId: "chat-1", messages: [message] });
    await enteredClaim;

    let detaching: Promise<void> | undefined;
    try {
      detaching = detachResource({ kind: "workspace" }, orgId, {
        resourceType: "agent",
        resourceId: "agent-1",
        workspaceId,
      });
      expect(await waitForLockWait(detaching)).toBe("blocked");
    } finally {
      release();
    }

    const claimed = await settle(claiming);
    expect(claimed.ok).toBe(true);
    const detached = await settle(detaching);
    expect(detached.ok).toBe(false);
    if (!detached.ok) {
      expect(detached.error).toBeInstanceOf(ConflictError);
      expect((detached.error as Error).message).toBe(
        "This Agent is replying in this Workspace. Stop it or wait until it finishes, then detach it",
      );
    }

    const attachments = await watcher.query(
      `SELECT "id" FROM "attachment" WHERE "resource_id" = 'agent-1'`,
    );
    expect(attachments.rows).toHaveLength(1);
    const sessions = await watcher.query<{ status: string }>(
      `SELECT "status" FROM "agent_session"`,
    );
    expect(sessions.rows.map((s) => s.status)).toEqual(["running"]);

    await sink.onFinish({
      runId: "chat-1",
      status: "cancelled",
      messages: [],
      stats: {},
    });
  });

  it("locks the Workspace before the Agent in the detach transaction", async () => {
    await holder.query("BEGIN");
    let detaching: Promise<void> | undefined;
    try {
      await holder.query(
        `SELECT "id" FROM "agent" WHERE "id" = 'agent-1' FOR UPDATE`,
      );
      detaching = detachResource({ kind: "workspace" }, orgId, {
        resourceType: "agent",
        resourceId: "agent-1",
        workspaceId,
      });
      expect(await waitForLockWait(detaching)).toBe("blocked");

      const { rows } = await watcher.query<{ count: number }>(
        `
          SELECT count(*)::int AS count
          FROM pg_locks l
          JOIN pg_stat_activity a ON a.pid = l.pid
          WHERE a.datname = current_database()
            AND l.relation = to_regclass('workspace')
            AND l.mode = 'RowShareLock'
            AND l.granted
            AND l.pid NOT IN ($1, $2)
        `,
        [holderPid, watcherPid],
      );
      expect(rows[0]?.count).toBeGreaterThan(0);
    } finally {
      await holder.query("ROLLBACK");
    }

    const detached = await settle(detaching);
    expect(detached.ok).toBe(true);
    const attachments = await watcher.query(
      `SELECT "id" FROM "attachment" WHERE "resource_id" = 'agent-1'`,
    );
    expect(attachments.rows).toEqual([]);
  });
});
