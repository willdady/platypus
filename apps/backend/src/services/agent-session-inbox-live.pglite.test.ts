import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import type { LanguageModelV3StreamPart } from "@ai-sdk/provider";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { mockSession } from "../test-utils.ts";

const { beforeClaim, holder, model } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  model: {
    calls: 0,
    holdFirst: null as Promise<void> | null,
    prompts: [] as string[],
  },
  beforeClaim: { run: undefined as (() => Promise<void>) | undefined },
}));

// why: a turn loads its summaries after its history and before its claim
vi.mock("./agent-session-summary.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./agent-session-summary.ts")>();
  return {
    ...actual,
    loadAgentSessionSummaries: async (agentSessionId: string) => {
      await beforeClaim.run?.();
      return actual.loadAgentSessionSummaries(agentSessionId);
    },
  };
});

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

const USAGE = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 4, text: 4, reasoning: undefined },
};

const streamChunks = (
  text: string,
  id: string,
): LanguageModelV3StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id },
  { type: "text-delta", id, delta: text.slice(0, 5) },
  { type: "text-delta", id, delta: text.slice(5) },
  { type: "text-end", id },
  {
    type: "finish",
    finishReason: { unified: "stop", raw: "stop" },
    usage: USAGE,
  },
];

vi.mock("../services/provider.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/provider.ts")>()),
  openProvider: () => ({
    languageModel: () =>
      new MockLanguageModelV3({
        doStream: (options) => {
          model.calls += 1;
          model.prompts.push(JSON.stringify(options.prompt));
          const call = model.calls;
          const chunks = streamChunks(`Reply ${call} complete.`, `t${call}`);
          const hold = call === 1 ? model.holdFirst : null;
          if (!hold) {
            return Promise.resolve({
              stream: convertArrayToReadableStream(chunks),
            });
          }
          const signal = options.abortSignal;
          return Promise.resolve({
            stream: new ReadableStream<LanguageModelV3StreamPart>({
              async start(controller) {
                if (signal?.aborted) {
                  controller.error(signal.reason);
                  return;
                }
                chunks
                  .slice(0, 3)
                  .forEach((chunk) => controller.enqueue(chunk));
                const aborted = new Promise<void>((resolve) => {
                  signal?.addEventListener("abort", () => resolve(), {
                    once: true,
                  });
                });
                await Promise.race([hold, aborted]);
                if (signal?.aborted) {
                  controller.error(signal.reason);
                  return;
                }
                chunks.slice(3).forEach((chunk) => controller.enqueue(chunk));
                controller.close();
              },
            }),
          });
        },
        doGenerate: () => Promise.reject(new Error("no generation in tests")),
      }),
  }),
}));

const { startTurn } = await import("./turn-start.ts");
const { createInboxEntry } = await import("./agent-session-inbox.ts");
const { deleteMessage, loadActivePath } =
  await import("./agent-session-messages.ts");
const { ConflictError } = await import("../errors.ts");
const { runRegistry } = await import("../runs/run-registry.ts");
const { default: app } = await import("../server.ts");

const ORG = "org-1";
const WORKSPACE = "ws-1";
const OWNER = "owner-1";
const AGENT = "agent-1";
const SESSION = "session-1";
const BASE = `/organizations/${ORG}/workspaces/${WORKSPACE}/sessions`;

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('${OWNER}', 'Olive', 'olive@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('${ORG}', 'Acme');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role")
      VALUES ('m-owner', '${ORG}', '${OWNER}', 'member');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('${WORKSPACE}', '${ORG}', '${OWNER}', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p1', '${ORG}', 'Provider', 'OpenAI', 'key', '[{"id":"m","passthroughFileTypes":[]}]'::jsonb, 'm');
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
  model.calls = 0;
  model.prompts = [];
  model.holdFirst = null;
  beforeClaim.run = undefined;
  mockSession({
    id: OWNER,
    name: "Olive",
    email: "olive@example.com",
    role: "user",
  });
  await pg.exec(`DELETE FROM "agent_session"`);
});

afterEach(async () => {
  model.holdFirst = null;
  for (const { runId } of runRegistry.heldRuns()) runRegistry.cancel(runId);
  await runRegistry.whenIdle(2_000);
});

const seedSession = async () => {
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status", "run_heartbeat_at")
     VALUES ($1, $2, $3, 'succeeded', now())`,
    [SESSION, WORKSPACE, AGENT],
  );
};

const ownerScope = () => ({
  principal: { kind: "user" as const, userId: OWNER, name: "Olive" },
  orgId: ORG,
  workspaceId: WORKSPACE,
  isWorkspaceOwner: true,
});

const writeScope = () => ({
  orgId: ORG,
  workspaceId: WORKSPACE,
  agentSessionId: SESSION,
  agentId: AGENT,
});

const inboxStates = async () =>
  (
    await pg.query<{ id: string; state: string }>(
      `SELECT "id", "state" FROM "agent_session_inbox"
       WHERE "agent_session_id" = $1 ORDER BY "position"`,
      [SESSION],
    )
  ).rows;

const textOf = (parts: { type: string; text?: string }[]) =>
  parts
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("");

const startLiveTurn = async () => {
  const response = await startTurn({
    scope: ownerScope(),
    agentSessionId: SESSION,
    request: {
      trigger: "submit",
      agentId: AGENT,
      message: {
        id: "u-live",
        role: "user",
        parts: [{ type: "text", text: "hello" }],
      },
      parentId: null,
    },
    includeMemories: true,
    origin: "http://backend",
    caller: "owner",
  });
  await vi.waitFor(() => expect(model.calls).toBe(1));
  return response;
};

describe("Session Inbox with the real AgentRunner", () => {
  it("answers two entries queued during a live reply in order, with complete replies", async () => {
    await seedSession();
    let release!: () => void;
    model.holdFirst = new Promise<void>((resolve) => {
      release = resolve;
    });
    const response = await startLiveTurn();

    await createInboxEntry(writeScope(), {
      id: "entry-1",
      parts: [{ type: "text", text: "entry one" }],
      delivery: "queue",
    });
    await createInboxEntry(writeScope(), {
      id: "entry-2",
      parts: [{ type: "text", text: "entry two" }],
      delivery: "queue",
    });
    expect(await inboxStates()).toEqual([
      { id: "entry-1", state: "waiting" },
      { id: "entry-2", state: "waiting" },
    ]);

    release();
    await vi.waitFor(
      async () => {
        expect(await inboxStates()).toEqual([
          { id: "entry-1", state: "delivered" },
          { id: "entry-2", state: "delivered" },
        ]);
        const session = await pg.query<{ active_leaf_id: string | null }>(
          `SELECT "active_leaf_id" FROM "agent_session" WHERE "id" = $1`,
          [SESSION],
        );
        const { messages } = await loadActivePath(
          SESSION,
          session.rows[0]?.active_leaf_id ?? null,
        );
        expect(messages).toHaveLength(6);
      },
      { timeout: 10_000 },
    );

    const session = await pg.query<{ active_leaf_id: string | null }>(
      `SELECT "active_leaf_id" FROM "agent_session" WHERE "id" = $1`,
      [SESSION],
    );
    const { messages } = await loadActivePath(
      SESSION,
      session.rows[0]?.active_leaf_id ?? null,
    );
    expect(messages.map(({ role }) => role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
      "assistant",
    ]);
    expect(messages.map(({ parts }) => textOf(parts))).toEqual([
      "hello",
      "Reply 1 complete.",
      "entry one",
      "Reply 2 complete.",
      "entry two",
      "Reply 3 complete.",
    ]);
    expect(model.calls).toBe(3);
    await runRegistry.whenIdle(2_000);
    await response.body?.cancel();
  });

  it("Stop during the first reply returns both entries and answers neither", async () => {
    await seedSession();
    model.holdFirst = new Promise<void>(() => {});
    const response = await startLiveTurn();

    await createInboxEntry(writeScope(), {
      id: "entry-1",
      parts: [{ type: "text", text: "entry one" }],
      delivery: "queue",
    });
    await createInboxEntry(writeScope(), {
      id: "entry-2",
      parts: [{ type: "text", text: "entry two" }],
      delivery: "queue",
    });

    const stop = await app.request(`${BASE}/${SESSION}/cancel`, {
      method: "POST",
    });
    expect(stop.status).toBe(200);
    const body = (await stop.json()) as {
      message: string;
      returned: Array<{ id: string; parts: unknown[] }>;
    };
    expect(body.message).toBe("Cancellation requested");
    expect(body.returned.map(({ id }) => id)).toEqual(["entry-1", "entry-2"]);
    expect(body.returned.map(({ parts }) => parts)).toEqual([
      [{ type: "text", text: "entry one" }],
      [{ type: "text", text: "entry two" }],
    ]);

    await vi.waitFor(async () => {
      expect(await inboxStates()).toEqual([
        { id: "entry-1", state: "removed" },
        { id: "entry-2", state: "removed" },
      ]);
    });
    await runRegistry.whenIdle(2_000);
    await new Promise((resolve) => setImmediate(resolve));

    expect(model.calls).toBe(1);
    const answered = await pg.query<{ id: string }>(
      `SELECT "id" FROM "agent_session_message"
       WHERE "agent_session_id" = $1
         AND ("id" IN ('entry-1', 'entry-2') OR "parent_id" IN ('entry-1', 'entry-2'))`,
      [SESSION],
    );
    expect(answered.rows).toEqual([]);
    await response.body?.cancel();
  });
});

describe("a message deleted while a turn is starting", () => {
  const turn = (
    request: Parameters<typeof startTurn>[0]["request"],
  ): Promise<Response> =>
    startTurn({
      scope: ownerScope(),
      agentSessionId: SESSION,
      request,
      includeMemories: true,
      origin: "http://backend",
      caller: "owner",
    });

  beforeEach(async () => {
    await seedSession();
    await pg.exec(`
      INSERT INTO "agent_session_message"
        ("agent_session_id", "id", "parent_id", "role", "parts")
        VALUES
          ('${SESSION}', 'u1', NULL, 'user', '[{"type":"text","text":"first question"}]'::jsonb),
          ('${SESSION}', 'a1', 'u1', 'assistant', '[{"type":"text","text":"first answer"}]'::jsonb);
      UPDATE "agent_session" SET "active_leaf_id" = 'a1' WHERE "id" = '${SESSION}';
    `);
    beforeClaim.run = () => deleteMessage(SESSION, "u1");
  });

  it("is left out of what that turn sends the model", async () => {
    const response = await turn({
      trigger: "submit",
      agentId: AGENT,
      message: {
        id: "u2",
        role: "user",
        parts: [{ type: "text", text: "second question" }],
      },
      parentId: "a1",
    });
    await response.text();

    expect(model.prompts).toHaveLength(1);
    expect(model.prompts[0]).not.toContain("first question");
    expect(model.prompts[0]).toContain("first answer");
    expect(model.prompts[0]).toContain("second question");
  });

  it("refuses to regenerate the reply to it, and leaves the Session as it was", async () => {
    await expect(
      turn({ trigger: "regenerate-message", agentId: AGENT, messageId: "a1" }),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(model.calls).toBe(0);
    const { rows } = await pg.query(
      `SELECT "status", "active_leaf_id" FROM "agent_session" WHERE "id" = $1`,
      [SESSION],
    );
    expect(rows).toEqual([{ status: "succeeded", active_leaf_id: "a1" }]);
  });
});
