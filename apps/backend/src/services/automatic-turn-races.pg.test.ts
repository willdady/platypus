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

const { harness } = vi.hoisted(() => ({
  harness: {
    calls: [] as Array<{
      runId: string;
      request: { automatic?: true };
      messages: unknown[];
    }>,
    active: 0,
    maxActive: 0,
    counter: 0,
  },
}));

type StreamParams = {
  input: {
    runId: string;
    request: { automatic?: true };
    messages: Array<{
      id: string;
      role: string;
      parts: unknown[];
    }>;
  };
  sink: {
    onStart: (ctx: { runId: string; messages: unknown[] }) => Promise<void>;
    onResolved: (ctx: {
      runId: string;
      plan: Record<string, unknown>;
    }) => Promise<void>;
    onFinish: (ctx: {
      runId: string;
      status: "succeeded";
      messages: unknown[];
      stats: Record<string, unknown>;
    }) => Promise<void>;
  };
};

vi.mock("../runs/agent-runner.ts", () => ({
  agentRunner: {
    stream: async ({ input, sink }: StreamParams) => {
      let started = false;
      try {
        await sink.onStart({ runId: input.runId, messages: input.messages });
        started = true;
        harness.calls.push({
          runId: input.runId,
          request: input.request,
          messages: input.messages,
        });
        harness.active += 1;
        harness.maxActive = Math.max(harness.maxActive, harness.active);
        harness.counter += 1;
        const replyId = input.request.automatic
          ? `auto-${harness.counter}`
          : `reply-${harness.counter}`;
        const reply = {
          id: replyId,
          role: "assistant" as const,
          ...(input.request.automatic
            ? {
                metadata: { automatic: true as const },
                parts: [
                  {
                    type: "data-task-result",
                    id: "task_result_child-1",
                    data: {
                      agentSessionId: "child-1",
                      agentName: "Child",
                      outcome: "succeeded",
                      text: "Task 1 result.",
                    },
                  },
                  { type: "text", text: "Automatic reply." },
                ],
              }
            : { parts: [{ type: "text", text: "User turn reply." }] }),
        };
        await sink.onResolved({
          runId: input.runId,
          plan: {
            resolved: {
              agentId: "parent-agent",
              providerId: "p1",
              modelId: "m",
            },
            resolvedModelId: "m",
          },
        });
        await sink.onFinish({
          runId: input.runId,
          status: "succeeded",
          messages: [...input.messages, reply],
          stats: {},
        });
        return new Response("stream");
      } finally {
        if (started) harness.active -= 1;
      }
    },
  },
}));

type InboxModule = typeof import("./agent-session-inbox.ts");
type BackendModule = typeof import("../index.ts");
type TransactionModule = typeof import("../db/transaction.ts");
type StartModule = typeof import("./agent-session-inbox-start.ts");

let scratch: ScratchPostgres;
let pool: BackendModule["pool"];
let db: BackendModule["db"];
let holder: pg.Client;
let watcher: pg.Client;
let startNextTurnFromInbox: StartModule["startNextTurnFromInbox"];
let createInboxEntry: InboxModule["createInboxEntry"];
let addTaskResult: InboxModule["addTaskResult"];
let transactionWithFollowUp: TransactionModule["transactionWithFollowUp"];
let ready = false;

const ORG = "org-1";
const WORKSPACE = "ws-1";
const OWNER = "user-1";
const PARENT = "parent";
const CHILD = "child-1";

beforeAll(async () => {
  scratch = await createScratchPostgres("automatic_turn_race");
  process.env.DATABASE_URL = scratch.url;
  useTempDiskStorage();
  ({ addTaskResult, createInboxEntry } =
    await import("./agent-session-inbox.ts"));
  ({ startNextTurnFromInbox } = await import("./agent-session-inbox-start.ts"));
  ({ transactionWithFollowUp } = await import("../db/transaction.ts"));
  ({ pool, db } = await import("../index.ts"));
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
  harness.calls = [];
  harness.active = 0;
  harness.maxActive = 0;
  harness.counter = 0;
  await holder.query(`
    UPDATE "agent_session" SET "active_leaf_id" = NULL;
    DELETE FROM "agent_session_inbox";
    DELETE FROM "agent_session_message";
    DELETE FROM "agent_session";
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
      VALUES ('p1', '${ORG}', 'P', 'OpenAI', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || '${WORKSPACE}', '${WORKSPACE}', 'provider', 'p1');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('parent-agent', '${WORKSPACE}', 'p1', 'Parent', 'Helps', 'm', 0),
             ('child-agent', '${WORKSPACE}', 'p1', 'Child', 'Works', 'm', 0);
    INSERT INTO "agent_session"
      ("id", "workspace_id", "agent_id", "status", "run_heartbeat_at")
      VALUES ('${PARENT}', '${WORKSPACE}', 'parent-agent', 'succeeded', now());
    INSERT INTO "agent_session"
      ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id",
       "run_heartbeat_at")
      VALUES ('${CHILD}', '${WORKSPACE}', 'child-agent', 'succeeded', '${PARENT}', now());
    INSERT INTO "agent_session_message"
      ("agent_session_id", "id", "parent_id", "role", "parts")
      VALUES ('${PARENT}', 'u-1', NULL, 'user', '[{"type":"text","text":"Start"}]'::jsonb);
    INSERT INTO "agent_session_message"
      ("agent_session_id", "id", "parent_id", "role", "parts", "metadata")
      VALUES ('${PARENT}', 'a-1', 'u-1', 'assistant',
              '[{"type":"text","text":"Started it."}]'::jsonb,
              '{"agentId":"parent-agent","delegatedSessions":{"call-1":"${CHILD}"}}'::jsonb);
    UPDATE "agent_session" SET "active_leaf_id" = 'a-1' WHERE "id" = '${PARENT}';
  `);
});

const writeScope = () => ({
  orgId: ORG,
  workspaceId: WORKSPACE,
  agentSessionId: PARENT,
  agentId: "parent-agent",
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

const inboxStates = async () =>
  (
    await holder.query<{ id: string; state: string }>(
      `SELECT "id", "state" FROM "agent_session_inbox"
       WHERE "agent_session_id" = '${PARENT}' ORDER BY "position"`,
    )
  ).rows;

describe("automatic Turn races on real Postgres", () => {
  it("starts one automatic Turn when two backend instances race", async () => {
    await holder.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "parts", "state",
          "task_agent_session_id", "task_outcome")
       VALUES ('${PARENT}', 'task_result_${CHILD}', 1, 'task_result',
               '[{"type":"text","text":"Task 1 result."}]'::jsonb, 'waiting',
               '${CHILD}', 'succeeded')`,
    );
    await holder.query("BEGIN");
    await holder.query(
      `SELECT "id" FROM "workspace" WHERE "id" = '${WORKSPACE}' FOR UPDATE`,
    );
    let raced: Promise<string[]> | undefined;
    try {
      raced = Promise.all([
        startNextTurnFromInbox({
          agentSessionId: PARENT,
          workspaceId: WORKSPACE,
        }),
        startNextTurnFromInbox({
          agentSessionId: PARENT,
          workspaceId: WORKSPACE,
        }),
      ]);
      await waitForLockWaiters(2);
    } finally {
      await holder.query("COMMIT");
    }
    const outcomes = await raced;
    expect(outcomes.filter((outcome) => outcome === "started")).toHaveLength(1);
    expect(outcomes).not.toContain("failed");
    await vi.waitFor(async () => {
      const rows = await inboxStates();
      expect(rows).toEqual([
        { id: `task_result_${CHILD}`, state: "delivered" },
      ]);
    });
    expect(harness.calls).toHaveLength(1);
    expect(harness.calls[0]?.request.automatic).toBe(true);
    const replies = await holder.query<{ id: string; role: string }>(
      `SELECT "id", "role" FROM "agent_session_message"
       WHERE "agent_session_id" = '${PARENT}' AND "role" = 'assistant'
       ORDER BY "created_at"`,
    );
    expect(replies.rows).toHaveLength(2);
  });

  it("starts Turn by Turn when a Task result races the User's message, losing neither", async () => {
    // why: the fake reply holds the part of a result with this Turn id
    await holder.query(
      `INSERT INTO "agent_session_turn"
         ("id", "agent_session_id", "requested_by", "parent_agent_session_id", "causing_agent_ids", "status", "started_at", "ended_at")
       VALUES ('${CHILD}', '${CHILD}', 'agent', '${PARENT}', '[]', 'succeeded', now(), now())`,
    );
    await holder.query("BEGIN");
    await holder.query(
      `SELECT "id" FROM "agent_session" WHERE "id" = '${PARENT}' FOR UPDATE`,
    );
    let raced: Promise<unknown> | undefined;
    try {
      raced = Promise.all([
        createInboxEntry(writeScope(), {
          id: "u-2",
          parts: [{ type: "text", text: "User message" }],
          delivery: "queue",
        }),
        transactionWithFollowUp(db, async (tx) => {
          await addTaskResult(tx, {
            turnId: CHILD,
            workspaceId: WORKSPACE,
            outcome: "succeeded",
            text: "Task 1 result.",
          });
        }),
      ]);
      await waitForLockWaiters(2);
    } finally {
      await holder.query("COMMIT");
    }
    await raced;

    await vi.waitFor(
      async () => {
        const rows = await inboxStates();
        expect(rows.map((row) => row.id).sort()).toEqual([
          `task_result_${CHILD}`,
          "u-2",
        ]);
        expect(rows.every((row) => row.state === "delivered")).toBe(true);
        expect(harness.active).toBe(0);
        expect(
          (
            await holder.query<{ count: number }>(
              `SELECT count(*)::int AS count FROM "agent_session_message"
             WHERE "agent_session_id" = '${PARENT}' AND "role" = 'user'`,
            )
          ).rows[0]?.count,
        ).toBe(2);
      },
      { timeout: 10_000 },
    );
    expect(harness.maxActive).toBe(1);
    expect(harness.calls.length).toBeGreaterThanOrEqual(1);
    expect(harness.calls.length).toBeLessThanOrEqual(2);
    const replies = await holder.query<{ parts: unknown }>(
      `SELECT "parts" FROM "agent_session_message"
       WHERE "agent_session_id" = '${PARENT}' AND "role" = 'assistant'
       ORDER BY "created_at"`,
    );
    const resultCopies = replies.rows
      .flatMap((row) =>
        Array.isArray(row.parts) ? (row.parts as unknown[]) : [],
      )
      .filter(
        (part) =>
          typeof part === "object" &&
          part !== null &&
          (part as { type?: unknown }).type === "data-task-result",
      );
    expect(resultCopies).toHaveLength(1);
  });
});
