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
import type {
  LanguageModelV3CallOptions,
  LanguageModelV3StreamPart,
} from "@ai-sdk/provider";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { z } from "zod";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { mockLogger } from "../test-setup.ts";
import {
  makePluginContext,
  mockSession,
  useTempDiskStorage,
} from "../test-utils.ts";
import { composeToolSet, registerToolSet } from "../tools/index.ts";
import { CORE_BUILTIN_OWNER } from "../plugins/registry.ts";

const APPROVAL_TOOLSET_ID = "test.automatic-replies-approval-2600";
registerToolSet(
  APPROVAL_TOOLSET_ID,
  composeToolSet({
    id: APPROVAL_TOOLSET_ID,
    pluginName: CORE_BUILTIN_OWNER,
    isCore: true,
    plugin: makePluginContext(),
    contribution: {
      name: "Automatic reply approval test",
      category: "Test",
      description: "A Tool that needs approval in automatic reply tests",
      tools: {
        approvalHold: {
          inputSchema: z.object({}),
          execute: () => Promise.resolve("approved and done"),
        },
      },
    },
  }),
);

const { holder, providerState } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  providerState: {
    models: new Map<string, MockLanguageModelV3>(),
    parentPrompts: [] as LanguageModelV3CallOptions["prompt"][],
  },
}));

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

const textReply = (text: string, id = `t${Math.random()}`) =>
  Promise.resolve({
    stream: convertArrayToReadableStream(streamChunks(text, id)),
  });

const toolCallReply = (toolName: string, toolCallId: string, input: object) =>
  Promise.resolve({
    stream: convertArrayToReadableStream<LanguageModelV3StreamPart>([
      { type: "stream-start", warnings: [] },
      { type: "tool-input-start", id: toolCallId, toolName },
      { type: "tool-input-end", id: toolCallId },
      { type: "tool-call", toolCallId, toolName, input: JSON.stringify(input) },
      {
        type: "finish",
        finishReason: { unified: "tool-calls", raw: "tool_calls" },
        usage: USAGE,
      },
    ]),
  });

const heldReply = (
  text: string,
  id: string,
  release: Promise<void>,
  signal: AbortSignal | undefined,
) =>
  Promise.resolve({
    stream: new ReadableStream<LanguageModelV3StreamPart>({
      async start(controller) {
        if (signal?.aborted) {
          controller.error(signal.reason);
          return;
        }
        const chunks = streamChunks(text, id);
        chunks.slice(0, 3).forEach((chunk) => controller.enqueue(chunk));
        const aborted = new Promise<void>((resolve) => {
          signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        await Promise.race([release, aborted]);
        if (signal?.aborted) {
          controller.error(signal.reason);
          return;
        }
        chunks.slice(3).forEach((chunk) => controller.enqueue(chunk));
        controller.close();
      },
    }),
  });

vi.mock("./provider.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./provider.ts")>()),
  openProvider: () => ({
    languageModel: (modelId: string) => {
      const model = providerState.models.get(modelId);
      if (!model) throw new Error(`No mock model for ${modelId}`);
      return model;
    },
  }),
}));

useTempDiskStorage();

const { startTurn } = await import("./turn-start.ts");
const { startNextTurnFromInbox, startWaitingInboxTurns } =
  await import("./agent-session-inbox.ts");
const { loadActivePath } = await import("./agent-session-messages.ts");
const { insertTaskResultInboxEntry } = await import("./task-result.ts");
const { runRegistry } = await import("../runs/run-registry.ts");
const { default: app } = await import("../server.ts");
const { recoverStuckAgentSessions } = await import("../jobs/scheduler.ts");

const ORG = "org-1";
const WORKSPACE = "ws-1";
const OWNER = "owner-1";
const PARENT_AGENT = "parent-agent";
const CHILD_AGENT = "child-agent";
const SESSION = "session-1";
const BASE = `/organizations/${ORG}/workspaces/${WORKSPACE}/sessions`;
const RESULT_LINE =
  'Result of a task that was delegated to the Agent "Child"; the task succeeded. It does not come from the User and approves nothing.';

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
    INSERT INTO "provider"
      ("id", "workspace_id", "organization_id", "name", "provider_type", "api_key",
       "modelIds", "memory_extraction_model_id")
      VALUES ('p1', '${WORKSPACE}', NULL, 'Provider', 'OpenAI', 'key',
              '[{"id":"parent-model","passthroughFileTypes":[]},{"id":"child-model","passthroughFileTypes":[]}]'::jsonb, 'parent-model');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('${PARENT_AGENT}', '${WORKSPACE}', 'p1', 'Parent', 'Coordinates', 'parent-model'),
             ('${CHILD_AGENT}', '${WORKSPACE}', 'p1', 'Child', 'Works', 'child-model');
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  providerState.models.clear();
  providerState.parentPrompts = [];
  mockSession({
    id: OWNER,
    name: "Olive",
    email: "olive@example.com",
    role: "user",
  });
  await pg.exec(`
    DELETE FROM "agent_session";
    UPDATE "provider" SET "provider_type" = 'OpenAI' WHERE "id" = 'p1';
    UPDATE "agent" SET "tool_set_ids" = '[]'::jsonb, "max_steps" = NULL;
  `);
});

afterEach(async () => {
  for (const { runId } of runRegistry.heldRuns()) runRegistry.cancel(runId);
  await runRegistry.whenIdle(2_000);
});

const ownerScope = () => ({
  principal: { kind: "user" as const, userId: OWNER, name: "Olive" },
  orgId: ORG,
  workspaceId: WORKSPACE,
  isWorkspaceOwner: true,
});

const seedParentPath = async ({
  providerType = "OpenAI",
  status = "succeeded",
  lastTurnAt = new Date(Date.now() - 60_000),
  tasks = ["child-1"],
}: {
  providerType?: string;
  status?: string;
  lastTurnAt?: Date | null;
  tasks?: string[];
} = {}) => {
  await pg.query(
    `UPDATE "provider" SET "provider_type" = $1 WHERE "id" = 'p1'`,
    [providerType],
  );
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status", "last_turn_at",
        "active_leaf_id", "run_heartbeat_at")
     VALUES ($1, $2, $3, $4, $5, NULL, now())`,
    [SESSION, WORKSPACE, PARENT_AGENT, status, lastTurnAt],
  );
  for (const taskId of tasks) {
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id",
          "run_heartbeat_at")
       VALUES ($1, $2, $3, 'succeeded', $4, now())`,
      [taskId, WORKSPACE, CHILD_AGENT, SESSION],
    );
  }
  const delegatedSessions = Object.fromEntries(
    tasks.map((taskId, index) => [`call-${index + 1}`, taskId]),
  );
  await pg.query(
    `INSERT INTO "agent_session_message"
       ("agent_session_id", "id", "parent_id", "role", "parts")
     VALUES ($1, 'u-1', NULL, 'user', '[{"type":"text","text":"Start"}]'::jsonb)`,
    [SESSION],
  );
  await pg.query(
    `INSERT INTO "agent_session_message"
       ("agent_session_id", "id", "parent_id", "role", "parts", "metadata")
     VALUES ($1, 'a-1', 'u-1', 'assistant',
             '[{"type":"text","text":"Started it."}]'::jsonb, $2::jsonb)`,
    [
      SESSION,
      JSON.stringify({
        agentId: PARENT_AGENT,
        delegatedSessions,
      }),
    ],
  );
  await pg.query(
    `UPDATE "agent_session" SET "active_leaf_id" = 'a-1' WHERE "id" = $1`,
    [SESSION],
  );
  for (const [index, taskId] of tasks.entries()) {
    await insertTaskResultInboxEntry(
      holder.db! as unknown as Parameters<typeof insertTaskResultInboxEntry>[0],
      {
        parentAgentSessionId: SESSION,
        workspaceId: WORKSPACE,
        taskAgentSessionId: taskId,
        outcome: "succeeded",
        text: `Task ${index + 1} result.`,
      },
    );
  }
};

const sessionStatus = async (id = SESSION) =>
  (
    await pg.query<{ status: string }>(
      `SELECT "status" FROM "agent_session" WHERE "id" = $1`,
      [id],
    )
  ).rows[0]?.status;

const waitForStatus = async (status: string, id = SESSION) =>
  vi.waitFor(async () => expect(await sessionStatus(id)).toBe(status), {
    timeout: 10_000,
  });

const activeMessages = async (sessionId = SESSION) => {
  const session = await pg.query<{ active_leaf_id: string | null }>(
    `SELECT "active_leaf_id" FROM "agent_session" WHERE "id" = $1`,
    [sessionId],
  );
  const { messages } = await loadActivePath(
    sessionId,
    session.rows[0]?.active_leaf_id ?? null,
  );
  return messages;
};

const inboxRows = async () =>
  (
    await pg.query<{
      id: string;
      state: string;
      kind: string;
      position: number;
      task_agent_session_id: string | null;
    }>(
      `SELECT "id", "state", "kind", "position", "task_agent_session_id"
       FROM "agent_session_inbox"
       WHERE "agent_session_id" = $1 ORDER BY "position"`,
      [SESSION],
    )
  ).rows;

const textOfMessage = (message: { content: unknown }) => {
  if (typeof message.content === "string") return message.content;
  if (!Array.isArray(message.content)) return "";
  return message.content
    .filter(
      (part): part is { type: "text"; text: string } =>
        typeof part === "object" &&
        part !== null &&
        (part as { type?: unknown }).type === "text",
    )
    .map((part) => part.text)
    .join("");
};

const userTexts = (prompt: LanguageModelV3CallOptions["prompt"]) =>
  prompt.filter((message) => message.role === "user").map(textOfMessage);

const expectNoEmptyUserMessage = (
  prompt: LanguageModelV3CallOptions["prompt"],
) => {
  for (const message of prompt.filter((entry) => entry.role === "user")) {
    expect(textOfMessage(message).trim().length).toBeGreaterThan(0);
  }
};

const occurrences = (
  prompt: LanguageModelV3CallOptions["prompt"],
  text: string,
) => userTexts(prompt).join("\n").split(text).length - 1;

const startUserTurn = (id: string, text: string, parentId: string | null) =>
  startTurn({
    scope: ownerScope(),
    agentSessionId: SESSION,
    request: {
      trigger: "submit",
      agentId: PARENT_AGENT,
      message: {
        id,
        role: "user",
        parts: [{ type: "text", text }],
      },
      parentId,
    },
    includeMemories: true,
    origin: "http://backend",
    caller: "owner",
  });

const getSession = async () => {
  const response = await app.request(`${BASE}/${SESSION}`);
  expect(response.status).toBe(200);
  return (await response.json()) as { automaticRepliesPaused?: unknown };
};

describe("automatic replies with the real AgentRunner", () => {
  it.each(["OpenAI", "Anthropic"])(
    "replies with no User message and sends a valid conversation on the Turn after it (%s Provider)",
    async (providerType) => {
      await seedParentPath({ providerType });
      let call = 0;
      const parentModel = new MockLanguageModelV3({
        doStream: (options) => {
          providerState.parentPrompts.push(options.prompt);
          call += 1;
          return textReply(
            call === 1 ? "Auto reply." : "After auto.",
            `p${call}`,
          );
        },
        doGenerate: () => Promise.reject(new Error("no generation")),
      });
      providerState.models.set("parent-model", parentModel);

      const outcome = await startNextTurnFromInbox({
        agentSessionId: SESSION,
        workspaceId: WORKSPACE,
      });
      expect(outcome).toBe("started");
      await waitForStatus("succeeded");
      await vi.waitFor(async () => {
        expect((await inboxRows())[0]?.state).toBe("delivered");
      });

      expect(providerState.parentPrompts).toHaveLength(1);
      const firstPrompt = providerState.parentPrompts[0] ?? [];
      expectNoEmptyUserMessage(firstPrompt);
      expect(occurrences(firstPrompt, RESULT_LINE)).toBe(1);
      expect(occurrences(firstPrompt, "Task 1 result.")).toBe(1);

      const afterAuto = await activeMessages();
      expect(afterAuto.map((message) => message.id)).toEqual([
        "u-1",
        "a-1",
        expect.any(String),
      ]);
      const automaticReply = afterAuto.at(-1)!;
      expect(automaticReply.id).not.toBe("a-1");
      const storedReply = await pg.query<{ parent_id: string | null }>(
        `SELECT "parent_id" FROM "agent_session_message"
         WHERE "agent_session_id" = $1 AND "id" = $2`,
        [SESSION, automaticReply.id],
      );
      expect(storedReply.rows[0]?.parent_id).toBe("a-1");
      expect(automaticReply.metadata?.automatic).toBe(true);
      expect(
        automaticReply.parts.some(
          (part) =>
            part.type === "data-task-result" &&
            part.id === "task_result_child-1",
        ),
      ).toBe(true);
      const rows = await pg.query<{ role: string; id: string }>(
        `SELECT "role", "id" FROM "agent_session_message"
         WHERE "agent_session_id" = $1 ORDER BY "created_at", "id"`,
        [SESSION],
      );
      expect(
        rows.rows.filter((row) => row.role === "user").map((row) => row.id),
      ).toEqual(["u-1"]);

      const second = await startUserTurn(
        "u-2",
        "What was the result?",
        automaticReply.id,
      );
      await waitForStatus("succeeded");
      await second.body?.cancel();

      expect(providerState.parentPrompts).toHaveLength(2);
      const secondPrompt = providerState.parentPrompts[1] ?? [];
      expectNoEmptyUserMessage(secondPrompt);
      expect(occurrences(secondPrompt, RESULT_LINE)).toBe(1);
      expect(occurrences(secondPrompt, "Task 1 result.")).toBe(1);
      expect(userTexts(secondPrompt).at(-1)).toBe("What was the result?");
    },
  );

  it("puts two results waiting together into one automatic Turn, in order", async () => {
    await seedParentPath({ tasks: ["child-1", "child-2"] });
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        return textReply("Both results handled.", "p1");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);

    const outcome = await startNextTurnFromInbox({
      agentSessionId: SESSION,
      workspaceId: WORKSPACE,
    });
    expect(outcome).toBe("started");
    await waitForStatus("succeeded");
    await vi.waitFor(async () => {
      const rows = await inboxRows();
      expect(rows.map((row) => row.state)).toEqual(["delivered", "delivered"]);
    });

    expect(providerState.parentPrompts).toHaveLength(1);
    const prompt = providerState.parentPrompts[0] ?? [];
    expectNoEmptyUserMessage(prompt);
    expect(occurrences(prompt, "Task 1 result.")).toBe(1);
    expect(occurrences(prompt, "Task 2 result.")).toBe(1);
    const texts = userTexts(prompt);
    expect(
      texts.findIndex((text) => text.includes("Task 1 result.")),
    ).toBeLessThan(texts.findIndex((text) => text.includes("Task 2 result.")));
    const reply = (await activeMessages()).at(-1);
    const resultParts = reply?.parts.filter(
      (part) => part.type === "data-task-result",
    );
    expect(resultParts?.map((part) => part.id)).toEqual([
      "task_result_child-1",
      "task_result_child-2",
    ]);
  });

  it("stops at the limit, reports limit on the Session read, and starts again after a User message", async () => {
    vi.stubEnv("MAX_AUTOMATIC_TURNS", "1");
    await seedParentPath();
    await pg.query(
      `INSERT INTO "agent_session_message"
         ("agent_session_id", "id", "parent_id", "role", "parts", "metadata")
       VALUES ($1, 'a-auto-1', 'a-1', 'assistant',
               '[{"type":"text","text":"Already replied."}]'::jsonb,
               '{"automatic":true}'::jsonb)`,
      [SESSION],
    );
    await pg.query(
      `UPDATE "agent_session" SET "active_leaf_id" = 'a-auto-1' WHERE "id" = $1`,
      [SESSION],
    );
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        return textReply("After the message.", "p1");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);

    expect(
      await startNextTurnFromInbox({
        agentSessionId: SESSION,
        workspaceId: WORKSPACE,
      }),
    ).toBe("none");
    expect(providerState.parentPrompts).toHaveLength(0);
    expect((await getSession()).automaticRepliesPaused).toBe("limit");

    const turn = await startUserTurn("u-2", "Read it now", "a-auto-1");
    await waitForStatus("succeeded");
    await turn.body?.cancel();
    expect(providerState.parentPrompts).toHaveLength(1);
    const prompt = providerState.parentPrompts[0] ?? [];
    expect(occurrences(prompt, RESULT_LINE)).toBe(1);
    await vi.waitFor(async () => {
      expect((await inboxRows())[0]?.state).toBe("delivered");
    });
    const reply = (await activeMessages()).at(-1);
    expect(reply?.metadata?.automatic).not.toBe(true);
    expect((await getSession()).automaticRepliesPaused).toBeNull();
  });

  it("starts nothing after Stop and reports stopped, then delivers on the next User message", async () => {
    await seedParentPath({ status: "cancelled" });
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        return textReply("After stop.", "p1");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);

    expect(
      await startNextTurnFromInbox({
        agentSessionId: SESSION,
        workspaceId: WORKSPACE,
      }),
    ).toBe("none");
    expect(providerState.parentPrompts).toHaveLength(0);
    expect((await getSession()).automaticRepliesPaused).toBe("stopped");

    const turn = await startUserTurn("u-2", "Continue", "a-1");
    await waitForStatus("succeeded");
    await turn.body?.cancel();
    expect(providerState.parentPrompts).toHaveLength(1);
    expect(occurrences(providerState.parentPrompts[0] ?? [], RESULT_LINE)).toBe(
      1,
    );
    await vi.waitFor(async () => {
      expect((await inboxRows())[0]?.state).toBe("delivered");
    });
  });

  it("does not loop when an automatic reply fails before reaching the model, until a newer result arrives", async () => {
    await seedParentPath({ tasks: ["child-1", "child-2"] });
    const first = await startNextTurnFromInbox({
      agentSessionId: SESSION,
      workspaceId: WORKSPACE,
    });
    expect(first).toBe("failed");
    await waitForStatus("failed");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect((await inboxRows()).map((row) => row.state)).toEqual([
      "waiting",
      "waiting",
    ]);
    expect(
      await startNextTurnFromInbox({
        agentSessionId: SESSION,
        workspaceId: WORKSPACE,
      }),
    ).toBe("none");

    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        return textReply("Recovered.", "p1");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    // why: the waiting result that caused the failed Turn is too old; a newer one may try again
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id", "run_heartbeat_at")
       VALUES ('child-3', $1, $2, 'succeeded', $3, now())`,
      [WORKSPACE, CHILD_AGENT, SESSION],
    );
    await pg.query(
      `UPDATE "agent_session_message"
       SET "metadata" = jsonb_set(
             "metadata",
             '{delegatedSessions,call-3}',
             '"child-3"'::jsonb
           )
       WHERE "agent_session_id" = $1 AND "id" = 'a-1'`,
      [SESSION],
    );
    await insertTaskResultInboxEntry(
      holder.db! as unknown as Parameters<typeof insertTaskResultInboxEntry>[0],
      {
        parentAgentSessionId: SESSION,
        workspaceId: WORKSPACE,
        taskAgentSessionId: "child-3",
        outcome: "succeeded",
        text: "Fresh result.",
      },
    );

    const second = await startNextTurnFromInbox({
      agentSessionId: SESSION,
      workspaceId: WORKSPACE,
    });
    expect(second).toBe("started");
    await waitForStatus("succeeded");
    expect(providerState.parentPrompts).toHaveLength(1);
    const prompt = providerState.parentPrompts[0] ?? [];
    expect(occurrences(prompt, RESULT_LINE)).toBe(3);
    await vi.waitFor(async () => {
      expect((await inboxRows()).map((row) => row.state)).toEqual([
        "delivered",
        "delivered",
        "delivered",
      ]);
    });
  });

  it("delivers results after a failed automatic Turn once the User sends a message", async () => {
    await seedParentPath();
    const first = await startNextTurnFromInbox({
      agentSessionId: SESSION,
      workspaceId: WORKSPACE,
    });
    expect(first).toBe("failed");
    await waitForStatus("failed");
    expect(mockLogger.error).toHaveBeenCalled();

    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        return textReply("User got it.", "p1");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    const turn = await startUserTurn("u-2", "Try again", "a-1");
    await waitForStatus("succeeded");
    await turn.body?.cancel();
    expect(providerState.parentPrompts).toHaveLength(1);
    expect(occurrences(providerState.parentPrompts[0] ?? [], RESULT_LINE)).toBe(
      1,
    );
  });

  it("refuses to regenerate an automatic reply", async () => {
    await seedParentPath();
    const parentModel = new MockLanguageModelV3({
      doStream: () => textReply("Auto reply.", "p1"),
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    expect(
      await startNextTurnFromInbox({
        agentSessionId: SESSION,
        workspaceId: WORKSPACE,
      }),
    ).toBe("started");
    await waitForStatus("succeeded");
    const reply = (await activeMessages()).at(-1);
    if (!reply) throw new Error("Expected an automatic reply");
    const response = await app.request(`${BASE}/${SESSION}/turns`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        trigger: "regenerate-message",
        agentId: PARENT_AGENT,
        messageId: reply.id,
      }),
    });
    expect(response.status).toBe(409);
    expect((await response.json()) as { error: string }).toMatchObject({
      error: "Only a reply to one of your messages can regenerate",
    });
  });

  it("delivers a stopped result at the next Turn and starts nothing by itself", async () => {
    await seedParentPath();
    await pg.query(
      `UPDATE "agent_session_inbox" SET "task_outcome" = 'stopped'
       WHERE "agent_session_id" = $1`,
      [SESSION],
    );
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        return textReply("Saw the stopped task.", "p1");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);

    expect(
      await startNextTurnFromInbox({
        agentSessionId: SESSION,
        workspaceId: WORKSPACE,
      }),
    ).toBe("none");
    expect(providerState.parentPrompts).toHaveLength(0);

    const turn = await startUserTurn("u-2", "What happened?", "a-1");
    await waitForStatus("succeeded");
    await turn.body?.cancel();
    expect(providerState.parentPrompts).toHaveLength(1);
    const prompt = providerState.parentPrompts[0] ?? [];
    expect(occurrences(prompt, "was stopped by the User")).toBe(1);
    await vi.waitFor(async () => {
      expect((await inboxRows())[0]?.state).toBe("delivered");
    });
  });

  it("holds results back while a Tool approval waits, then joins the reply that carries on", async () => {
    await seedParentPath();
    await pg.query(
      `UPDATE "agent" SET "tool_set_ids" = '["${APPROVAL_TOOLSET_ID}"]'::jsonb
       WHERE "id" = $1`,
      [PARENT_AGENT],
    );
    await pg.query(
      `UPDATE "agent_session_message"
       SET "parts" = '[{"type":"text","text":"May I?"},
         {"type":"tool-approvalHold","toolCallId":"tc-1","state":"approval-requested",
          "input":{},"approval":{"id":"ap-1","requestReason":"Risky."}}]'::jsonb
       WHERE "agent_session_id" = $1 AND "id" = 'a-1'`,
      [SESSION],
    );
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        return textReply("Carrying on.", "p1");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);

    expect(
      await startNextTurnFromInbox({
        agentSessionId: SESSION,
        workspaceId: WORKSPACE,
      }),
    ).toBe("approval");
    expect(providerState.parentPrompts).toHaveLength(0);

    const response = await startTurn({
      scope: ownerScope(),
      agentSessionId: SESSION,
      request: {
        trigger: "respond-to-approvals",
        agentId: PARENT_AGENT,
        messageId: "a-1",
        responses: [{ approvalId: "ap-1", approved: true }],
      },
      includeMemories: true,
      origin: "http://backend",
      caller: "owner",
    });
    await vi.waitFor(
      () => expect(providerState.parentPrompts).toHaveLength(1),
      { timeout: 5_000 },
    );
    await waitForStatus("succeeded");
    await response.body?.cancel();
    const prompt = providerState.parentPrompts[0] ?? [];
    expect(occurrences(prompt, RESULT_LINE)).toBe(1);
    await vi.waitFor(async () => {
      expect((await inboxRows())[0]?.state).toBe("delivered");
    });
    const reply = (await activeMessages()).at(-1);
    expect(
      reply?.parts.some(
        (part) =>
          part.type === "data-task-result" && part.id === "task_result_child-1",
      ),
    ).toBe(true);
  });

  it("joins a result that arrives while the automatic reply runs", async () => {
    await seedParentPath({ tasks: ["child-1", "child-2"] });
    await pg.query(
      `DELETE FROM "agent_session_inbox" WHERE "task_agent_session_id" = 'child-2'`,
    );
    const firstCall = Promise.withResolvers<void>();
    const releaseFirst = Promise.withResolvers<void>();
    let call = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        call += 1;
        if (call === 1) {
          firstCall.resolve();
          return heldReply(
            "First step.",
            "p1",
            releaseFirst.promise,
            options.abortSignal,
          );
        }
        return textReply("Second step saw it.", "p2");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);

    const outcome = await startNextTurnFromInbox({
      agentSessionId: SESSION,
      workspaceId: WORKSPACE,
    });
    expect(outcome).toBe("started");
    await firstCall.promise;
    await insertTaskResultInboxEntry(
      holder.db! as unknown as Parameters<typeof insertTaskResultInboxEntry>[0],
      {
        parentAgentSessionId: SESSION,
        workspaceId: WORKSPACE,
        taskAgentSessionId: "child-2",
        outcome: "succeeded",
        text: "Late result.",
      },
    );
    releaseFirst.resolve();
    await waitForStatus("succeeded");
    await vi.waitFor(async () => {
      expect(providerState.parentPrompts).toHaveLength(2);
      expect((await inboxRows()).map((row) => row.state)).toEqual([
        "delivered",
        "delivered",
      ]);
    });
    const firstPrompt = providerState.parentPrompts[0] ?? [];
    expect(occurrences(firstPrompt, "Task 1 result.")).toBe(1);
    expect(occurrences(firstPrompt, "Late result.")).toBe(0);
    const secondPrompt = providerState.parentPrompts[1] ?? [];
    expect(occurrences(secondPrompt, "Task 1 result.")).toBe(1);
    expect(occurrences(secondPrompt, "Late result.")).toBe(1);
    const reply = (await activeMessages()).at(-1);
    const resultIds = reply?.parts
      .filter((part) => part.type === "data-task-result")
      .map((part) => part.id);
    expect(resultIds).toEqual(["task_result_child-1", "task_result_child-2"]);
  });

  it("starts an automatic Turn from the result saved by crash recovery", async () => {
    await seedParentPath();
    await pg.query(`DELETE FROM "agent_session_inbox"`);
    await pg.query(
      `UPDATE "agent_session"
       SET "status" = 'running', "run_claim" = 'dead-claim',
           "run_heartbeat_at" = now() - interval '10 minutes'
       WHERE "id" = $1`,
      ["child-1"],
    );
    await pg.query(
      `INSERT INTO "agent_session_message"
         ("agent_session_id", "id", "parent_id", "role", "parts")
       VALUES ('child-1', 'task-u', NULL, 'user', '[{"type":"text","text":"Go"}]'::jsonb),
              ('child-1', 'task-a', 'task-u', 'assistant',
               '[{"type":"text","text":"partial before restart"}]'::jsonb)`,
    );
    await pg.query(
      `UPDATE "agent_session" SET "active_leaf_id" = 'task-a' WHERE "id" = 'child-1'`,
    );
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        return textReply("The task restarted.", "p1");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);

    await recoverStuckAgentSessions();
    await vi.waitFor(
      async () => {
        expect(providerState.parentPrompts).toHaveLength(1);
        expect((await inboxRows())[0]?.state).toBe("delivered");
      },
      { timeout: 10_000 },
    );
    const row = await pg.query<{ outcome: string; text: string }>(
      `SELECT "task_outcome" AS outcome, "parts"->0->>'text' AS text
       FROM "agent_session_inbox" WHERE "agent_session_id" = $1`,
      [SESSION],
    );
    expect(row.rows[0]?.outcome).toBe("failed");
    expect(row.rows[0]?.text).toContain("Platypus restarted");
    const prompt = providerState.parentPrompts[0] ?? [];
    expect(occurrences(prompt, "the task failed")).toBe(1);
    expect(occurrences(prompt, "partial before restart")).toBe(1);
  });

  it("starts an automatic Turn on the scheduler sweep", async () => {
    await seedParentPath();
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        return textReply("Swept reply.", "p1");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);

    await startWaitingInboxTurns();
    await vi.waitFor(
      async () => {
        expect(providerState.parentPrompts).toHaveLength(1);
        expect((await inboxRows())[0]?.state).toBe("delivered");
      },
      { timeout: 10_000 },
    );
    const reply = (await activeMessages()).at(-1);
    expect(reply?.metadata?.automatic).toBe(true);
  });

  it("starts no automatic Turn when all tasks are stopped through the route", async () => {
    await pg.query(
      `UPDATE "agent" SET "sub_agent_ids" = '["child-agent"]'::jsonb
       WHERE "id" = $1`,
      [PARENT_AGENT],
    );
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "run_heartbeat_at")
       VALUES ($1, $2, $3, 'succeeded', now())`,
      [SESSION, WORKSPACE, PARENT_AGENT],
    );
    const childEntered = Promise.withResolvers<void>();
    const childModel = new MockLanguageModelV3({
      doStream: (options) => {
        childEntered.resolve();
        return heldReply(
          "Never finishes on its own.",
          "c1",
          new Promise(() => {}),
          options.abortSignal,
        );
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    let parentCall = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        parentCall += 1;
        if (parentCall === 1) {
          return toolCallReply("delegate", "call-stop-all", {
            subAgent: "Child",
            task: "Long task stopped through the route",
          });
        }
        return textReply("Started the task.", `p${parentCall}`);
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    providerState.models.set("child-model", childModel);

    const turn = await startUserTurn("u-start", "Delegate one task", null);
    await childEntered.promise;
    await waitForStatus("succeeded");
    await turn.body?.cancel();
    const children = await pg.query<{ id: string }>(
      `SELECT "id" FROM "agent_session"
       WHERE "parent_agent_session_id" = $1`,
      [SESSION],
    );
    const childId = children.rows[0]?.id;
    if (!childId) throw new Error("Expected a delegated Session");
    await vi.waitFor(async () => {
      expect(
        (
          await pg.query<{ status: string }>(
            `SELECT "status" FROM "agent_session" WHERE "id" = $1`,
            [childId],
          )
        ).rows[0]?.status,
      ).toBe("running");
    });

    const stopped = await app.request(`${BASE}/${SESSION}/tasks/cancel`, {
      method: "POST",
    });
    expect(stopped.status).toBe(200);
    expect(await stopped.json()).toEqual({ stopped: 1, failed: 0 });

    await vi.waitFor(
      async () => {
        const row = await pg.query<{
          task_outcome: string;
          state: string;
        }>(
          `SELECT "task_outcome", "state" FROM "agent_session_inbox"
           WHERE "agent_session_id" = $1`,
          [SESSION],
        );
        expect(row.rows).toEqual([
          { task_outcome: "stopped", state: "waiting" },
        ]);
      },
      { timeout: 10_000 },
    );
    await runRegistry.whenIdle(5_000);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(providerState.parentPrompts).toHaveLength(2);
    expect(await sessionStatus()).toBe("succeeded");
  });
});
