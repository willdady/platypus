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
import type { ConcreteModelId } from "@platypus/schemas";
import { transactionWithFollowUp, type Database } from "../db/transaction.ts";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { ConflictError } from "../errors.ts";
import { mockLogger } from "../test-setup.ts";
import { useTempDiskStorage } from "../test-utils.ts";
import { getStorage } from "../storage/index.ts";
import type { RunInput, RunStatus } from "../runs/types.ts";
import type { AgentSessionSink } from "../runs/sinks/agent-session-sink.ts";

type TestStreamParams = { input: RunInput; sink: AgentSessionSink };

const { holder, harness, afterStore, mockValidateTurnAttachments } = vi.hoisted(
  () => ({
    holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
    harness: {
      calls: [] as RunInput[],
      impl: null as null | ((params: TestStreamParams) => Promise<Response>),
      statusFor: null as null | ((input: RunInput) => RunStatus),
    },
    afterStore: {
      current: null as
        null | ((stored: { parts: unknown[] }[]) => Promise<void>),
    },
    mockValidateTurnAttachments: vi.fn().mockResolvedValue(undefined),
  }),
);

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("../runs/agent-runner.ts", () => ({
  agentRunner: {
    stream: (params: TestStreamParams) => harness.impl!(params),
  },
}));

vi.mock("../services/turn-execution.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/turn-execution.ts")>()),
  validateTurnAttachments: mockValidateTurnAttachments,
}));

vi.mock("../storage/utils.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../storage/utils.ts")>();
  return {
    ...actual,
    extractFiles: async (
      messages: Parameters<typeof actual.extractFiles>[0],
      context: Parameters<typeof actual.extractFiles>[1],
    ) => {
      const stored = await actual.extractFiles(messages, context);
      if (afterStore.current) await afterStore.current(stored);
      return stored;
    },
  };
});

useTempDiskStorage();

const { startTurn } = await import("./turn-start.ts");
const {
  createInboxEntry,
  markWaitingInboxRemovedForSession,
  removeInboxForTransfer,
  startWaitingInboxTurns,
} = await import("./agent-session-inbox.ts");
const { startNextTurnFromInbox } =
  await import("./agent-session-inbox-start.ts");
const { recoverStuckAgentSessions } =
  await import("./agent-session-run-lifecycle.ts");

let pg: PGlite;

const ORG = "org-1";
const WORKSPACE = "ws-1";
const OWNER = "u1";
const AGENT = "agent-1";
const SESSION = "session-1";

const writeScope = () => ({
  orgId: ORG,
  workspaceId: WORKSPACE,
  agentSessionId: SESSION,
  agentId: AGENT,
});

const plan = () => ({
  resolved: { agentId: AGENT, providerId: "p1", modelId: "m" },
  resolvedModelId: "m" as ConcreteModelId,
});

const assistantReply = (input: RunInput) => ({
  id: `reply-${input.turnId ?? "turn"}`,
  role: "assistant" as const,
  parts: [{ type: "text" as const, text: "Done." }],
});

const completeTurn = async (
  params: TestStreamParams,
  status: RunStatus,
): Promise<void> => {
  const { input, sink } = params;
  await sink.onStart({ runId: input.runId, messages: input.messages });
  await sink.onResolved({ runId: input.runId, plan: plan() });
  await sink.onFinish({
    runId: input.runId,
    status,
    messages: [...input.messages, assistantReply(input)],
    stats: {},
  });
};

const installImmediateStream = () => {
  harness.impl = async (params) => {
    harness.calls.push(params.input);
    await completeTurn(
      params,
      harness.statusFor?.(params.input) ?? "succeeded",
    );
    return new Response("stream");
  };
};

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('${OWNER}', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('${ORG}', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('${WORKSPACE}', '${ORG}', '${OWNER}', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p1', '${ORG}', 'Provider', 'OpenAI', 'key', '[]', 'm');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || '${WORKSPACE}', '${WORKSPACE}', 'provider', 'p1');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('${AGENT}', '${WORKSPACE}', 'p1', 'Agent', 'Helps', 'm', 0);
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  await pg.exec(`DELETE FROM "agent_session"`);
  // why: drain run-end kicks left by the previous test before it sees this test's Session
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  harness.calls = [];
  harness.statusFor = null;
  harness.impl = null;
  installImmediateStream();
});

const seedSession = async (
  overrides: {
    id?: string;
    status?: string;
    runClaim?: string | null;
    runHeartbeatAt?: Date;
  } = {},
) => {
  const id = overrides.id ?? SESSION;
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status", "run_claim", "run_heartbeat_at")
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      id,
      WORKSPACE,
      AGENT,
      overrides.status ?? "succeeded",
      overrides.runClaim ?? null,
      overrides.runHeartbeatAt ?? new Date(),
    ],
  );
};

const setActiveLeaf = async (leafId: string, id = SESSION) => {
  await pg.query(
    `UPDATE "agent_session" SET "active_leaf_id" = $2 WHERE "id" = $1`,
    [id, leafId],
  );
};

const seedMessage = async (
  id: string,
  parentId: string | null,
  role: "user" | "assistant",
  parts: unknown[],
  overrides: { sessionId?: string; deletedAt?: Date | null } = {},
) => {
  await pg.query(
    `INSERT INTO "agent_session_message"
       ("agent_session_id", "id", "parent_id", "role", "parts", "deleted_at")
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
    [
      overrides.sessionId ?? SESSION,
      id,
      parentId,
      role,
      JSON.stringify(parts),
      overrides.deletedAt ?? null,
    ],
  );
};

const addEntry = (id: string, delivery: "steer" | "queue", text = id) =>
  createInboxEntry(writeScope(), {
    id,
    parts: [{ type: "text", text }],
    delivery,
  });

const inboxRows = async () =>
  (
    await pg.query<{
      id: string;
      state: string;
      delivery: string;
      position: number;
    }>(
      `SELECT "id", "state", "delivery", "position"
       FROM "agent_session_inbox" ORDER BY "position"`,
    )
  ).rows;

const messageIds = async () =>
  (
    await pg.query<{ id: string }>(
      `SELECT "id" FROM "agent_session_message" ORDER BY "created_at", "id"`,
    )
  ).rows.map(({ id }) => id);

const statusOf = async (id = SESSION) =>
  (
    await pg.query<{ status: string }>(
      `SELECT "status" FROM "agent_session" WHERE "id" = $1`,
      [id],
    )
  ).rows[0]?.status;

const ownerScope = () => ({
  principal: { kind: "user" as const, userId: OWNER, name: "Jane" },
  orgId: ORG,
  workspaceId: WORKSPACE,
  isWorkspaceOwner: true,
});

const startLiveRun = async (messageId: string) => {
  let finish: ((status: RunStatus) => Promise<void>) | undefined;
  harness.impl = async (params) => {
    harness.calls.push(params.input);
    await params.sink.onStart({
      runId: params.input.runId,
      messages: params.input.messages,
    });
    await params.sink.onResolved({
      runId: params.input.runId,
      plan: plan(),
    });
    finish = (status) =>
      params.sink.onFinish({
        runId: params.input.runId,
        status,
        messages: [
          ...params.input.messages,
          ...(status === "succeeded" ? [assistantReply(params.input)] : []),
        ],
        stats: {},
      });
    return new Response("stream");
  };
  await startTurn({
    scope: ownerScope(),
    agentSessionId: SESSION,
    request: {
      trigger: "submit",
      agentId: AGENT,
      message: {
        id: messageId,
        role: "user",
        parts: [{ type: "text", text: "hi" }],
      },
      parentId: null,
    },
    includeMemories: true,
    origin: "http://backend",
    caller: "owner",
  });
  if (!finish) throw new Error("The live turn did not start");
  // why: the live stream stays pending; later Turns run to completion
  installImmediateStream();
  return () => finish!("succeeded");
};

const messageIdsOfTurns = () =>
  harness.calls
    .map((input) => input.messages.at(-1))
    .filter((message) => message?.role === "user")
    .map((message) => message?.id);

describe("the Session Inbox", () => {
  it("delivers three queued messages each in its own Turn, in order", async () => {
    await seedSession();
    const finish = await startLiveRun("u-live");

    await addEntry("q1", "queue");
    await addEntry("q2", "queue");
    await addEntry("q3", "queue");
    expect(harness.calls).toHaveLength(1);

    await finish();
    await vi.waitFor(async () => {
      expect(
        (await inboxRows()).every((row) => row.state === "delivered"),
      ).toBe(true);
    });

    expect(messageIdsOfTurns()).toEqual(["u-live", "q1", "q2", "q3"]);
    const replies = await pg.query<{ id: string }>(
      `SELECT "id" FROM "agent_session_message" WHERE "role" = 'assistant' ORDER BY "created_at"`,
    );
    expect(replies.rows).toHaveLength(4);
  });

  it("answers a waiting steer entry before an older queue entry", async () => {
    await seedSession();
    const finish = await startLiveRun("u-live");

    await addEntry("q1", "queue");
    await addEntry("s1", "steer");
    await addEntry("q2", "queue");
    await finish();
    await vi.waitFor(async () => {
      expect(
        (await inboxRows()).every((row) => row.state === "delivered"),
      ).toBe(true);
    });

    expect(messageIdsOfTurns()).toEqual(["u-live", "s1", "q1", "q2"]);
  });

  it("saves one entry for a repeated id and starts one Turn", async () => {
    await seedSession();

    const first = await createInboxEntry(writeScope(), {
      id: "same",
      parts: [{ type: "text", text: "first" }],
      delivery: "queue",
    });
    const second = await createInboxEntry(writeScope(), {
      id: "same",
      parts: [{ type: "text", text: "second" }],
      delivery: "steer",
    });

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.entry.delivery).toBe("queue");
    await vi.waitFor(async () => {
      expect((await inboxRows())[0]?.state).toBe("delivered");
    });
    expect(await inboxRows()).toHaveLength(1);
    expect(messageIdsOfTurns()).toEqual(["same"]);
    expect(await messageIds()).toContain("same");
  });

  it("refuses a removed entry's id with a conflict", async () => {
    await seedSession();
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
       VALUES ($1, 'removed-1', 1, 'user', 'queue', '[{"type":"text","text":"old"}]'::jsonb, 'removed')`,
      [SESSION],
    );

    await expect(
      createInboxEntry(writeScope(), {
        id: "removed-1",
        parts: [{ type: "text", text: "new" }],
        delivery: "queue",
      }),
    ).rejects.toThrow(ConflictError);
    expect(await inboxRows()).toEqual([
      expect.objectContaining({ id: "removed-1", state: "removed" }),
    ]);
  });

  it("refuses a removed entry that appears mid-save and cleans up its stored file", async () => {
    await seedSession();
    let storedKey = "";
    afterStore.current = async (stored) => {
      const part = stored[0]?.parts[0] as { url?: string } | undefined;
      storedKey = part?.url?.replace(/^storage:\/\//, "") ?? "";
      expect(storedKey).not.toBe("");
      expect(await getStorage().get(storedKey)).not.toBeNull();
      await pg.query(
        `INSERT INTO "agent_session_inbox"
           ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
         VALUES ($1, 'removed-race', 1, 'user', 'queue', '[{"type":"text","text":"old"}]'::jsonb, 'removed')`,
        [SESSION],
      );
    };
    try {
      await expect(
        createInboxEntry(writeScope(), {
          id: "removed-race",
          parts: [
            {
              type: "file",
              mediaType: "text/plain",
              filename: "note.txt",
              url: `data:text/plain;base64,${Buffer.from("hello").toString("base64")}`,
            },
          ],
          delivery: "queue",
        }),
      ).rejects.toThrow(ConflictError);
    } finally {
      afterStore.current = null;
    }

    expect(storedKey).not.toBe("");
    expect(await getStorage().get(storedKey)).toBeNull();
    expect(await inboxRows()).toEqual([
      expect.objectContaining({ id: "removed-race", state: "removed" }),
    ]);
  });

  it("removes waiting entries and deletes their files when the Workspace is transferred", async () => {
    await seedSession({ status: "running", runClaim: "claim-1" });
    const { entry } = await createInboxEntry(writeScope(), {
      id: "entry-1",
      parts: [
        {
          type: "file",
          mediaType: "text/plain",
          filename: "note.txt",
          url: `data:text/plain;base64,${Buffer.from("private").toString("base64")}`,
        },
      ],
      delivery: "queue",
    });
    const [part] = entry.parts;
    const key =
      part.type === "file" ? part.url.replace(/^storage:\/\//, "") : "";
    expect(await getStorage().get(key)).not.toBeNull();

    await transactionWithFollowUp(
      holder.db as unknown as Database,
      async (tx) => {
        await removeInboxForTransfer(tx, {
          orgId: ORG,
          workspaceId: WORKSPACE,
        });
        // why: a transfer that rolls back must still have the file
        expect(await getStorage().get(key)).not.toBeNull();
      },
    );

    expect(await inboxRows()).toEqual([
      expect.objectContaining({ id: "entry-1", state: "removed" }),
    ]);
    expect(await getStorage().get(key)).toBeNull();
  });

  it("uses the entry id and active leaf for the Turn", async () => {
    await seedSession();
    await seedMessage("u0", null, "user", [{ type: "text", text: "old" }]);
    await seedMessage("a0", "u0", "assistant", [
      { type: "text", text: "reply" },
    ]);
    await setActiveLeaf("a0");

    await createInboxEntry(writeScope(), {
      id: "entry-1",
      parts: [{ type: "text", text: "new question" }],
      delivery: "queue",
    });

    await vi.waitFor(async () => {
      expect((await inboxRows())[0]?.state).toBe("delivered");
    });
    expect(harness.calls).toHaveLength(1);
    expect(harness.calls[0]?.request).toEqual({ agentId: "agent-1" });
    const stored = await pg.query<{ parent_id: string }>(
      `SELECT "parent_id" FROM "agent_session_message"
       WHERE "agent_session_id" = $1 AND "id" = 'entry-1'`,
      [SESSION],
    );
    expect(stored.rows).toEqual([{ parent_id: "a0" }]);
  });

  it("rolls back and retries when the active leaf changed before the claim", async () => {
    await seedSession();
    await seedMessage("u0", null, "user", [{ type: "text", text: "old" }]);
    await seedMessage("a0", "u0", "assistant", [
      { type: "text", text: "old reply" },
    ]);
    await seedMessage("a1", "u0", "assistant", [
      { type: "text", text: "other reply" },
    ]);
    await setActiveLeaf("a0");

    let first = true;
    harness.impl = async (params) => {
      harness.calls.push(params.input);
      if (first) {
        first = false;
        await pg.query(
          `UPDATE "agent_session" SET "active_leaf_id" = 'a1' WHERE "id" = $1`,
          [SESSION],
        );
      }
      await completeTurn(params, "succeeded");
      return new Response("stream");
    };

    await addEntry("entry-1", "queue");
    await vi.waitFor(async () => {
      expect((await inboxRows())[0]?.state).toBe("delivered");
    });

    expect(harness.calls).toHaveLength(2);
    const stored = await pg.query<{ parent_id: string }>(
      `SELECT "parent_id" FROM "agent_session_message"
       WHERE "agent_session_id" = $1 AND "id" = 'entry-1'`,
      [SESSION],
    );
    expect(stored.rows).toEqual([{ parent_id: "a1" }]);
  });

  it("rolls back and retries when the waiting entry was edited before the claim", async () => {
    await seedSession();
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
       VALUES ($1, 'entry-1', 1, 'user', 'queue', '[{"type":"text","text":"old"}]'::jsonb, 'waiting')`,
      [SESSION],
    );
    let first = true;
    harness.impl = async (params) => {
      harness.calls.push(params.input);
      if (first) {
        first = false;
        await pg.query(
          `UPDATE "agent_session_inbox"
           SET "parts" = '[{"type":"text","text":"new"}]'::jsonb,
               "updated_at" = $2
           WHERE "agent_session_id" = $1 AND "id" = 'entry-1'`,
          [SESSION, new Date(Date.now() + 1000)],
        );
      }
      await completeTurn(params, "succeeded");
      return new Response("stream");
    };

    const outcome = await startNextTurnFromInbox({
      agentSessionId: SESSION,
      workspaceId: WORKSPACE,
    });
    expect(outcome).toBe("started");
    expect(harness.calls).toHaveLength(2);
    const stored = await pg.query<{ parts: unknown[] }>(
      `SELECT "parts" FROM "agent_session_message"
       WHERE "agent_session_id" = $1 AND "id" = 'entry-1'`,
      [SESSION],
    );
    expect(stored.rows).toEqual([{ parts: [{ type: "text", text: "new" }] }]);
  });

  it("answers a User message saved before an automatic Turn claims, not the Task result", async () => {
    await seedSession({ status: "succeeded" });
    await seedMessage("u0", null, "user", [{ type: "text", text: "old" }]);
    await seedMessage("a0", "u0", "assistant", [
      { type: "text", text: "started it" },
    ]);
    await setActiveLeaf("a0");
    await pg.query(
      `UPDATE "agent_session_message"
       SET "metadata" = '{"delegatedSessions":{"call-1":"child-1"}}'::jsonb
       WHERE "id" = 'a0'`,
    );
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id")
       VALUES ('child-1', $1, $2, 'succeeded', $3)`,
      [WORKSPACE, AGENT, SESSION],
    );
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "parts",
          "task_agent_session_id", "task_outcome")
       VALUES ($1, 'result-1', 1, 'task_result',
               '[{"type":"text","text":"found it"}]'::jsonb, 'child-1', 'succeeded')`,
      [SESSION],
    );
    harness.impl = async (params) => {
      harness.calls.push(params.input);
      if (harness.calls.length === 1) {
        await pg.query(
          `INSERT INTO "agent_session_inbox"
             ("agent_session_id", "id", "position", "kind", "delivery", "parts")
           VALUES ($1, 'entry-1', 2, 'user', 'queue',
                   '[{"type":"text","text":"wait"}]'::jsonb)`,
          [SESSION],
        );
      }
      // why: the stub never delivers the result, so a third Turn must not end and start a fourth
      if (harness.calls.length <= 2) await completeTurn(params, "succeeded");
      return new Response("stream");
    };

    expect(
      await startNextTurnFromInbox({
        agentSessionId: SESSION,
        workspaceId: WORKSPACE,
      }),
    ).toBe("started");

    expect(harness.calls[0]?.request.automatic).toBe(true);
    expect(harness.calls[1]?.request.automatic).toBeUndefined();
    expect(harness.calls[1]?.messages.at(-1)?.id).toBe("entry-1");
  });

  it("rolls back the claim without a message when the entry is no longer waiting", async () => {
    await seedSession({ status: "succeeded" });
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
       VALUES ($1, 'entry-1', 1, 'user', 'queue', '[{"type":"text","text":"hi"}]'::jsonb, 'waiting')`,
      [SESSION],
    );
    harness.impl = async (params) => {
      harness.calls.push(params.input);
      await pg.query(
        `UPDATE "agent_session_inbox" SET "state" = 'removed'
         WHERE "agent_session_id" = $1 AND "id" = 'entry-1'`,
        [SESSION],
      );
      await completeTurn(params, "succeeded");
      return new Response("stream");
    };

    const outcome = await startNextTurnFromInbox({
      agentSessionId: SESSION,
      workspaceId: WORKSPACE,
    });

    expect(outcome).toBe("none");
    expect(await statusOf()).toBe("succeeded");
    expect(await messageIds()).toEqual([]);
  });

  it("starts one reply and writes one User message when two instances race", async () => {
    await seedSession();
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
       VALUES ($1, 'entry-1', 1, 'user', 'queue', '[{"type":"text","text":"hi"}]'::jsonb, 'waiting')`,
      [SESSION],
    );
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let arrivals = 0;
    let chain = Promise.resolve();
    harness.impl = async (params) => {
      harness.calls.push(params.input);
      arrivals += 1;
      await gate;
      const run = chain.then(async () => {
        await completeTurn(params, "succeeded");
      });
      chain = run.catch(() => undefined);
      await run;
      return new Response("stream");
    };

    const first = startNextTurnFromInbox({
      agentSessionId: SESSION,
      workspaceId: WORKSPACE,
    });
    const second = startNextTurnFromInbox({
      agentSessionId: SESSION,
      workspaceId: WORKSPACE,
    });
    await vi.waitFor(() => expect(arrivals).toBe(2));
    release();

    const outcomes = await Promise.all([first, second]);
    expect(outcomes.filter((outcome) => outcome === "started")).toHaveLength(1);
    expect(outcomes).not.toContain("failed");
    expect(await messageIds()).toEqual(expect.arrayContaining(["entry-1"]));
    const userMessages = await pg.query<{ count: number }>(
      `SELECT count(*)::int AS "count" FROM "agent_session_message"
       WHERE "agent_session_id" = $1 AND "id" = 'entry-1'`,
      [SESSION],
    );
    expect(userMessages.rows[0]?.count).toBe(1);
    const replies = await pg.query<{ count: number }>(
      `SELECT count(*)::int AS "count" FROM "agent_session_message"
       WHERE "agent_session_id" = $1 AND "role" = 'assistant'`,
      [SESSION],
    );
    expect(replies.rows[0]?.count).toBe(1);
    expect((await inboxRows())[0]?.state).toBe("delivered");
    expect(mockLogger.error).not.toHaveBeenCalled();
  });

  it("starts a waiting entry from the scheduler after a crash once its heartbeat is stale", async () => {
    await seedSession({
      status: "running",
      runClaim: "dead-claim",
      runHeartbeatAt: new Date(Date.now() - 2 * 60 * 1000),
    });
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
       VALUES ($1, 'entry-1', 1, 'user', 'queue', '[{"type":"text","text":"hi"}]'::jsonb, 'waiting')`,
      [SESSION],
    );

    await recoverStuckAgentSessions();
    expect(await statusOf()).toBe("failed");
    await startWaitingInboxTurns();

    await vi.waitFor(async () => {
      expect((await inboxRows())[0]?.state).toBe("delivered");
    });
    expect(harness.calls).toHaveLength(1);
    expect(harness.calls[0]?.messages.at(-1)?.id).toBe("entry-1");
  });

  it("skips an entry whose id an ordinary Turn already used and answers the entry behind it", async () => {
    await seedSession();
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
       VALUES ($1, 'used-by-turn', 1, 'user', 'queue', '[{"type":"text","text":"from inbox"}]'::jsonb, 'waiting'),
              ($1, 'behind', 2, 'user', 'queue', '[{"type":"text","text":"behind"}]'::jsonb, 'waiting')`,
      [SESSION],
    );

    await startTurn({
      scope: ownerScope(),
      agentSessionId: SESSION,
      request: {
        trigger: "submit",
        agentId: AGENT,
        message: {
          id: "used-by-turn",
          role: "user",
          parts: [{ type: "text", text: "ordinary turn" }],
        },
        parentId: null,
      },
      includeMemories: true,
      origin: "http://backend",
      caller: "owner",
    });

    await vi.waitFor(async () => {
      expect((await inboxRows()).map(({ state }) => state)).toEqual([
        "delivered",
        "delivered",
      ]);
    });
    expect(harness.calls).toHaveLength(2);
    expect(harness.calls[1]?.messages.at(-1)?.id).toBe("behind");
    const used = await pg.query<{ parts: unknown[] }>(
      `SELECT "parts" FROM "agent_session_message"
       WHERE "agent_session_id" = $1 AND "id" = 'used-by-turn'`,
      [SESSION],
    );
    expect(used.rows).toEqual([
      { parts: [{ type: "text", text: "ordinary turn" }] },
    ]);
    expect(await messageIds()).toContain("behind");
  });

  it("starts nothing while a Tool approval is waiting, then answers after the approval reply ends", async () => {
    const asked = {
      type: "tool-wipe",
      toolCallId: "tc1",
      state: "approval-requested",
      input: { path: "/data" },
      approval: { id: "ap1", requestReason: "Risky." },
    };
    await seedSession();
    await seedMessage("u1", null, "user", [{ type: "text", text: "start" }]);
    await seedMessage("a1", "u1", "assistant", [
      { type: "text", text: "May I?" },
      asked,
    ]);
    await setActiveLeaf("a1");

    await addEntry("entry-1", "queue");
    await new Promise((resolve) => setImmediate(resolve));
    expect(harness.calls).toHaveLength(0);
    expect((await inboxRows())[0]?.state).toBe("waiting");

    await startTurn({
      scope: ownerScope(),
      agentSessionId: SESSION,
      request: {
        trigger: "respond-to-approvals",
        messageId: "a1",
        responses: [{ approvalId: "ap1", approved: true }],
      },
      includeMemories: true,
      origin: "http://backend",
      caller: "owner",
    });

    await vi.waitFor(async () => {
      expect((await inboxRows())[0]?.state).toBe("delivered");
    });
    expect(
      harness.calls.some((input) =>
        input.messages.some((message) => message.id === "entry-1"),
      ),
    ).toBe(true);
  });

  it("answers the next entry when the previous reply fails", async () => {
    await seedSession();
    const finish = await startLiveRun("u-live");
    await addEntry("q1", "queue");
    await addEntry("q2", "queue");
    harness.statusFor = (input) =>
      input.messages.at(-1)?.id === "q1" ? "failed" : "succeeded";

    await finish();
    await vi.waitFor(async () => {
      expect(
        (await inboxRows()).every((row) => row.state === "delivered"),
      ).toBe(true);
    });
    expect(messageIdsOfTurns()).toEqual(["u-live", "q1", "q2"]);
  });

  it("answers an entry added before the reply ends", async () => {
    await seedSession();
    const finish = await startLiveRun("u-live");
    await addEntry("entry-1", "queue");
    expect((await inboxRows())[0]?.state).toBe("waiting");

    await finish();
    await vi.waitFor(async () => {
      expect((await inboxRows())[0]?.state).toBe("delivered");
    });
    expect(messageIdsOfTurns()).toContain("entry-1");
  });

  it("answers an entry added after the reply ended", async () => {
    await seedSession();
    const finish = await startLiveRun("u-live");
    await finish();
    await vi.waitFor(() => expect(harness.calls).toHaveLength(1));

    await addEntry("entry-1", "queue");
    await vi.waitFor(async () => {
      expect((await inboxRows())[0]?.state).toBe("delivered");
    });
    expect(messageIdsOfTurns()).toEqual(["u-live", "entry-1"]);
  });

  it("does not answer entries that Stop returned", async () => {
    await seedSession();
    const finish = await startLiveRun("u-live");
    await addEntry("q1", "queue");
    await addEntry("q2", "queue");

    const returned = await markWaitingInboxRemovedForSession(SESSION);
    expect(returned.map(({ id }) => id)).toEqual(["q1", "q2"]);
    await finish();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(harness.calls).toHaveLength(1);
    expect(await inboxRows()).toEqual([
      expect.objectContaining({ id: "q1", state: "removed" }),
      expect.objectContaining({ id: "q2", state: "removed" }),
    ]);
  });

  it("leaves the entry waiting while the Agent is archived and answers it after restore", async () => {
    await seedSession();
    await pg.query(`UPDATE "agent" SET "archived_at" = now() WHERE "id" = $1`, [
      AGENT,
    ]);
    try {
      await pg.query(
        `INSERT INTO "agent_session_inbox"
           ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
         VALUES ($1, 'entry-1', 1, 'user', 'queue', '[{"type":"text","text":"hi"}]'::jsonb, 'waiting')`,
        [SESSION],
      );
      const outcome = await startNextTurnFromInbox({
        agentSessionId: SESSION,
        workspaceId: WORKSPACE,
      });
      expect(outcome).toBe("busy");
      expect((await inboxRows())[0]?.state).toBe("waiting");
      expect(await messageIds()).toEqual([]);
    } finally {
      await pg.query(
        `UPDATE "agent" SET "archived_at" = null WHERE "id" = $1`,
        [AGENT],
      );
    }

    await startWaitingInboxTurns();
    await vi.waitFor(async () => {
      expect((await inboxRows())[0]?.state).toBe("delivered");
    });
    expect(harness.calls).toHaveLength(1);
    expect(messageIdsOfTurns()).toEqual(["entry-1"]);
  });

  it("leaves the entry waiting while the Shared Agent is detached and answers it after attach", async () => {
    await seedSession();
    await pg.exec(`
      INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p-shared', '${ORG}', 'Shared', 'OpenAI', 'key', '[]', 'm');
      UPDATE "agent"
      SET "workspace_id" = NULL, "organization_id" = '${ORG}', "provider_id" = 'p-shared'
      WHERE "id" = '${AGENT}';
      INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
        VALUES ('att-agent', '${WORKSPACE}', 'agent', '${AGENT}');
      INSERT INTO "agent_session_inbox"
        ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
        VALUES ('${SESSION}', 'entry-1', 1, 'user', 'queue', '[{"type":"text","text":"hi"}]'::jsonb, 'waiting');
    `);
    try {
      await pg.exec(`DELETE FROM "attachment" WHERE "id" = 'att-agent'`);
      const outcome = await startNextTurnFromInbox({
        agentSessionId: SESSION,
        workspaceId: WORKSPACE,
      });
      expect(outcome).toBe("busy");
      expect((await inboxRows())[0]?.state).toBe("waiting");
      expect(await messageIds()).toEqual([]);

      await pg.exec(`
        INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
          VALUES ('att-agent', '${WORKSPACE}', 'agent', '${AGENT}');
      `);
      await startWaitingInboxTurns();
      await vi.waitFor(async () => {
        expect((await inboxRows())[0]?.state).toBe("delivered");
      });
      expect(harness.calls).toHaveLength(1);
      expect(messageIdsOfTurns()).toEqual(["entry-1"]);
    } finally {
      await pg.exec(`
        UPDATE "agent"
        SET "workspace_id" = '${WORKSPACE}', "organization_id" = NULL, "provider_id" = 'p1'
        WHERE "id" = '${AGENT}';
        DELETE FROM "attachment";
        DELETE FROM "provider" WHERE "id" = 'p-shared';
      `);
    }
  });

  it("logs no error when another instance wins the claim", async () => {
    await seedSession();
    const finish = await startLiveRun("u-live");
    await addEntry("q1", "queue");
    await finish();
    await vi.waitFor(async () => {
      expect((await inboxRows())[0]?.state).toBe("delivered");
    });
    expect(mockLogger.error).not.toHaveBeenCalled();
  });
  it("answers a waiting steer entry whose claim died before its reply was saved", async () => {
    await seedSession({
      status: "running",
      runClaim: "dead-claim",
      runHeartbeatAt: new Date(Date.now() - 2 * 60 * 1000),
    });
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state", "taken_by")
       VALUES ($1, 'entry-1', 1, 'user', 'steer', '[{"type":"text","text":"hi"}]'::jsonb, 'waiting', 'dead-claim')`,
      [SESSION],
    );

    await recoverStuckAgentSessions();
    expect(await statusOf()).toBe("failed");
    await startWaitingInboxTurns();

    await vi.waitFor(async () => {
      expect((await inboxRows())[0]?.state).toBe("delivered");
    });
    expect(harness.calls).toHaveLength(1);
    expect(harness.calls[0]?.messages.at(-1)?.id).toBe("entry-1");
  });

  it("marks an entry delivered without a Turn when a saved message already has its steering part", async () => {
    await seedSession();
    await seedMessage("m1", null, "assistant", [
      {
        type: "steering-message",
        id: "entry-1",
        parts: [{ type: "text", text: "already saved" }],
      },
    ]);
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
       VALUES ($1, 'entry-1', 1, 'user', 'steer', '[{"type":"text","text":"already saved"}]'::jsonb, 'waiting')`,
      [SESSION],
    );

    const outcome = await startNextTurnFromInbox({
      agentSessionId: SESSION,
      workspaceId: WORKSPACE,
    });

    expect(outcome).toBe("none");
    expect(harness.calls).toHaveLength(0);
    expect((await inboxRows())[0]?.state).toBe("delivered");
    expect(await messageIds()).toEqual(["m1"]);
  });

  it("writes one User message and one reply when two instances race for a steer entry", async () => {
    await seedSession();
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
       VALUES ($1, 'entry-1', 1, 'user', 'steer', '[{"type":"text","text":"hi"}]'::jsonb, 'waiting')`,
      [SESSION],
    );
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let arrivals = 0;
    let chain = Promise.resolve();
    harness.impl = async (params) => {
      harness.calls.push(params.input);
      arrivals += 1;
      await gate;
      const run = chain.then(async () => {
        await completeTurn(params, "succeeded");
      });
      chain = run.catch(() => undefined);
      await run;
      return new Response("stream");
    };

    const first = startNextTurnFromInbox({
      agentSessionId: SESSION,
      workspaceId: WORKSPACE,
    });
    const second = startNextTurnFromInbox({
      agentSessionId: SESSION,
      workspaceId: WORKSPACE,
    });
    await vi.waitFor(() => expect(arrivals).toBe(2));
    release();

    const outcomes = await Promise.all([first, second]);
    expect(outcomes.filter((outcome) => outcome === "started")).toHaveLength(1);
    expect(outcomes).not.toContain("failed");
    const userMessages = await pg.query<{ count: number }>(
      `SELECT count(*)::int AS "count" FROM "agent_session_message"
       WHERE "agent_session_id" = $1 AND "id" = 'entry-1'`,
      [SESSION],
    );
    expect(userMessages.rows[0]?.count).toBe(1);
    const replies = await pg.query<{ count: number }>(
      `SELECT count(*)::int AS "count" FROM "agent_session_message"
       WHERE "agent_session_id" = $1 AND "role" = 'assistant'`,
      [SESSION],
    );
    expect(replies.rows[0]?.count).toBe(1);
    expect((await inboxRows())[0]?.state).toBe("delivered");
  });

  it("gives up after every claim attempt is refused, warns, and leaves the entry waiting", async () => {
    await seedSession();
    // why: insert directly, so creating the entry does not kick a start of its own
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
       VALUES ($1, 'entry-1', 1, 'user', 'queue', '[{"type":"text","text":"hi"}]'::jsonb, 'waiting')`,
      [SESSION],
    );
    let attempts = 0;
    harness.impl = async (params) => {
      attempts += 1;
      await pg.query(
        `UPDATE "agent_session_inbox"
         SET "parts" = $2::jsonb
         WHERE "agent_session_id" = $1 AND "id" = 'entry-1'`,
        [
          SESSION,
          JSON.stringify([{ type: "text", text: `edited ${attempts}` }]),
        ],
      );
      await completeTurn(params, "succeeded");
      return new Response("stream");
    };

    const outcome = await startNextTurnFromInbox({
      agentSessionId: SESSION,
      workspaceId: WORKSPACE,
    });

    expect(outcome).toBe("busy");
    // why: MAX_CLAIM_RETRIES is the Inbox's limit on refused claims
    expect(attempts).toBe(10);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      { agentSessionId: SESSION },
      "Gave up starting the next Turn from the Inbox after repeated retries",
    );
    expect((await inboxRows())[0]?.state).toBe("waiting");
    expect(await messageIds()).toEqual([]);
  });
});
