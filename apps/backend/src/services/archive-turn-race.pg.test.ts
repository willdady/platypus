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
import { ConflictError, ValidationError } from "../errors.ts";

// why: test-setup installs the fake db; this test needs the real pool
vi.unmock("../index.ts");
vi.unmock("../auth.ts");

type Outcome = "blocked" | "ran" | "failed";
type AgentService = typeof import("./agent.ts");
type TriggerService = typeof import("./trigger.ts");
type SinkModule = typeof import("../runs/sinks/agent-session-sink.ts");
type BackendModule = typeof import("../index.ts");

const orgId = "org-1";
const workspaceId = "ws-1";

let scratch: ScratchPostgres;
let pool: BackendModule["pool"];
let holder: pg.Client;
let watcher: pg.Client;
let archiveAgent: AgentService["archiveAgent"];
let createTrigger: TriggerService["createTrigger"];
let updateTrigger: TriggerService["updateTrigger"];
let AgentSessionSink: SinkModule["AgentSessionSink"];
let ready = false;

beforeAll(async () => {
  scratch = await createScratchPostgres("archive_turn_race");
  process.env.DATABASE_URL = scratch.url;
  ({ archiveAgent } = await import("./agent.ts"));
  ({ createTrigger, updateTrigger } = await import("./trigger.ts"));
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
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', '${workspaceId}', 'p1', 'Helper', 'Helps', 'm', 0);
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

describe("archiving and claiming a turn at the same moment", () => {
  it("makes a turn wait while archive holds the Agent, then refuses it", async () => {
    await holder.query("BEGIN");
    let committed = false;
    try {
      await holder.query(
        `SELECT "id" FROM "agent" WHERE "id" = 'agent-1' FOR UPDATE`,
      );
      await holder.query(
        `UPDATE "agent" SET "archived_at" = now(), "updated_at" = now() WHERE "id" = 'agent-1'`,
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

    const archived = await watcher.query<{ archived_at: Date | null }>(
      `SELECT "archived_at" FROM "agent" WHERE "id" = 'agent-1'`,
    );
    expect(archived.rows[0]?.archived_at).not.toBeNull();
    const sessions = await watcher.query<{ status: string }>(
      `SELECT "status" FROM "agent_session"`,
    );
    expect(sessions.rows).toEqual([]);
  });

  it("makes archive wait while a turn holds the Agent, then refuses while it replies", async () => {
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

    let archiving: Promise<void> | undefined;
    try {
      archiving = archiveAgent(
        { kind: "workspace", ctx: { orgId, workspaceId } },
        "agent-1",
      );
      expect(await waitForLockWait(archiving)).toBe("blocked");
    } finally {
      release();
    }

    const claimed = await settle(claiming);
    expect(claimed.ok).toBe(true);
    const archived = await settle(archiving);
    expect(archived.ok).toBe(false);
    if (!archived.ok) {
      expect(archived.error).toBeInstanceOf(ConflictError);
      expect((archived.error as Error).message).toBe(
        "This Agent is replying. Stop it or wait until it finishes, then archive it",
      );
    }

    const agentRows = await watcher.query<{ archived_at: Date | null }>(
      `SELECT "archived_at" FROM "agent" WHERE "id" = 'agent-1'`,
    );
    expect(agentRows.rows[0]?.archived_at).toBeNull();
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
});

describe("archiving an Agent and saving a Trigger for it at the same moment", () => {
  const ctx = { orgId, workspaceId, ownerId: "u1" };
  const fields = {
    agentId: "agent-1",
    type: "event" as const,
    name: "On card",
    instruction: "Go",
    enabled: true,
    maxRunsToKeep: 5,
    includeMemories: false,
    extractMemories: false,
    config: { events: ["card.created" as const] },
  };

  it.each(["create", "update"] as const)(
    "makes the %s wait while archive holds the Agent, then refuses it",
    async (write) => {
      await holder.query(`
        INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
          VALUES ('agent-2', '${workspaceId}', 'p1', 'Other', 'Helps', 'm', 0);
        INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
          VALUES ('t1', '${workspaceId}', 'agent-2', 'event', 'T', 'Go', '{"events":["card.created"]}');
      `);
      await holder.query("BEGIN");
      let committed = false;
      try {
        await holder.query(
          `UPDATE "agent" SET "archived_at" = now() WHERE "id" = 'agent-1'`,
        );
        const saving = settle(
          write === "create"
            ? createTrigger(ctx, fields, { allowInbound: true })
            : updateTrigger(
                ctx,
                "t1",
                { agentId: "agent-1" },
                { allowInbound: true },
              ),
        );
        expect(await waitForLockWait(saving)).toBe("blocked");
        await holder.query("COMMIT");
        committed = true;

        const saved = await saving;
        expect(saved.ok).toBe(false);
        if (!saved.ok) expect(saved.error).toBeInstanceOf(ValidationError);
      } finally {
        if (!committed) await holder.query("ROLLBACK");
      }
      const { rows } = await watcher.query(
        `SELECT "id" FROM "trigger" WHERE "agent_id" = 'agent-1'`,
      );
      expect(rows).toEqual([]);
    },
  );
});
