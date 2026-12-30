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
import { APICallError } from "ai";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { z } from "zod";
import { DEFAULT_MAX_EXTRACTED_TEXT_CHARS } from "@platypus/schemas";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { mockLogger } from "../test-setup.ts";
import {
  makePluginContext,
  mockSession,
  useTempDiskStorage,
} from "../test-utils.ts";
import { composeToolSet, registerToolSet } from "../tools/index.ts";
import { CORE_BUILTIN_OWNER } from "../plugins/registry.ts";

const NOOP_TOOLSET_ID = "test.task-result-noop-2598";
const BROKEN_TOOLSET_ID = "test.task-result-broken-2598";

registerToolSet(
  NOOP_TOOLSET_ID,
  composeToolSet({
    id: NOOP_TOOLSET_ID,
    pluginName: CORE_BUILTIN_OWNER,
    isCore: true,
    plugin: makePluginContext(),
    contribution: {
      name: "Task result noop test",
      category: "Test",
      description: "A no-op Tool for step-ceiling task result tests",
      tools: {
        noop: {
          inputSchema: z.object({}),
          execute: () => Promise.resolve("ok"),
        },
      },
    },
  }),
);

registerToolSet(BROKEN_TOOLSET_ID, {
  name: "Broken Tool set",
  category: "Test",
  description: "A Tool set whose factory always fails",
  buildTurnTools: () => Promise.reject(new Error("Tools unavailable")),
});

const { holder, providerState } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  providerState: {
    models: new Map<string, MockLanguageModelV3>(),
    parentPrompts: [] as LanguageModelV3CallOptions["prompt"][],
    childPrompts: [] as LanguageModelV3CallOptions["prompt"][],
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
  finish: "stop" | "length" = "stop",
): LanguageModelV3StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id },
  { type: "text-delta", id, delta: text.slice(0, 5) },
  { type: "text-delta", id, delta: text.slice(5) },
  { type: "text-end", id },
  {
    type: "finish",
    finishReason: {
      unified: finish,
      raw: finish === "length" ? "max_tokens" : finish,
    },
    usage: USAGE,
  },
];

const toolCallChunks = (
  toolName: string,
  toolCallId: string,
  input = "{}",
): LanguageModelV3StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "tool-input-start", id: toolCallId, toolName },
  { type: "tool-input-end", id: toolCallId },
  { type: "tool-call", toolCallId, toolName, input },
  {
    type: "finish",
    finishReason: { unified: "tool-calls", raw: "tool_calls" },
    usage: USAGE,
  },
];

const textReply = (
  text: string,
  id = `t${Math.random()}`,
  finish: "stop" | "length" = "stop",
) =>
  Promise.resolve({
    stream: convertArrayToReadableStream(streamChunks(text, id, finish)),
  });

const toolReply = (toolName: string, toolCallId: string, input = "{}") =>
  Promise.resolve({
    stream: convertArrayToReadableStream(
      toolCallChunks(toolName, toolCallId, input),
    ),
  });

const delegateCallsReply = (
  calls: Array<{ callId: string; task: string }>,
): Promise<{
  stream: ReadableStream<LanguageModelV3StreamPart>;
}> =>
  Promise.resolve({
    stream: convertArrayToReadableStream([
      { type: "stream-start", warnings: [] },
      ...calls.flatMap(({ callId, task }): LanguageModelV3StreamPart[] => [
        { type: "tool-input-start", id: callId, toolName: DELEGATE_TOOL_NAME },
        { type: "tool-input-end", id: callId },
        {
          type: "tool-call",
          toolCallId: callId,
          toolName: DELEGATE_TOOL_NAME,
          input: JSON.stringify({ subAgent: "Child", task }),
        },
      ]),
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
const { loadActivePath, switchActivePath } =
  await import("./agent-session-messages.ts");
const { runRegistry } = await import("../runs/run-registry.ts");
const { default: app } = await import("../server.ts");
const { DELEGATE_TOOL_NAME } = await import("../tools/turn-tool-names.ts");
const { createInboxSteering } = await import("./agent-session-steering.ts");
const { driveAgentSession } = await import("../runs/drive.ts");
const { startRun } = await import("../runs/run-lifecycle.ts");
const { recoverStuckAgentSessions } =
  await import("./agent-session-run-lifecycle.ts");
const { archiveAgent } = await import("./agent.ts");
const { agentRunner } = await import("../runs/agent-runner.ts");
const { AgentSessionSink } =
  await import("../runs/sinks/agent-session-sink.ts");
const { delegatedAuthority } = await import("./delegated-authority.ts");
const { addTaskResult } = await import("./agent-session-inbox.ts");
const { transactionWithFollowUp } = await import("../db/transaction.ts");

const ORG = "org-1";
const WORKSPACE = "ws-1";
const OWNER = "owner-1";
const PARENT_AGENT = "parent-agent";
const CHILD_AGENT = "child-agent";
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
      VALUES ('p1', '${ORG}', 'Provider', 'OpenAI', 'key', '[{"id":"parent-model","passthroughFileTypes":[]},{"id":"child-model","passthroughFileTypes":[]}]'::jsonb, 'parent-model');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || '${WORKSPACE}', '${WORKSPACE}', 'provider', 'p1');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('${PARENT_AGENT}', '${WORKSPACE}', 'p1', 'Parent', 'Coordinates', 'parent-model');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('${CHILD_AGENT}', '${WORKSPACE}', 'p1', 'Child', 'Works', 'child-model');
    UPDATE "agent" SET "sub_agent_ids" = '["${CHILD_AGENT}"]'::jsonb WHERE "id" = '${PARENT_AGENT}';
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubEnv("MAX_AUTOMATIC_TURNS", "0");
  providerState.models.clear();
  providerState.parentPrompts = [];
  providerState.childPrompts = [];
  mockSession({
    id: OWNER,
    name: "Olive",
    email: "olive@example.com",
    role: "user",
  });
  await pg.exec(`
    DELETE FROM "agent_session";
    UPDATE "agent"
    SET "max_steps" = null, "tool_set_ids" = '[]'::jsonb, "archived_at" = NULL
  `);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const { runId } of runRegistry.heldRuns()) runRegistry.cancel(runId);
  await runRegistry.whenIdle(2_000);
});

const seedSession = async () => {
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status", "run_heartbeat_at")
     VALUES ($1, $2, $3, 'succeeded', now())`,
    [SESSION, WORKSPACE, PARENT_AGENT],
  );
};

const ownerScope = () => ({
  principal: { kind: "user" as const, userId: OWNER, name: "Olive" },
  orgId: ORG,
  workspaceId: WORKSPACE,
  isWorkspaceOwner: true,
});

const startTurnWith = async (options: {
  id?: string;
  text?: string;
  parentId?: string | null;
}) => {
  const response = await startTurn({
    scope: ownerScope(),
    agentSessionId: SESSION,
    request: {
      trigger: "submit",
      agentId: PARENT_AGENT,
      message: {
        id: options.id ?? "u-live",
        role: "user",
        parts: [{ type: "text", text: options.text ?? "hello" }],
      },
      parentId: options.parentId ?? null,
    },
    includeMemories: true,
    origin: "http://backend",
    caller: "owner",
  });
  return response;
};

const sessionStatus = async (id = SESSION) =>
  (
    await pg.query<{ status: string }>(
      `SELECT "status" FROM "agent_session" WHERE "id" = $1`,
      [id],
    )
  ).rows[0]?.status;

const childSessions = async () =>
  (
    await pg.query<{
      id: string;
      status: string;
    }>(
      `SELECT "id", "status" FROM "agent_session"
       WHERE "parent_agent_session_id" = $1 ORDER BY "created_at", "id"`,
      [SESSION],
    )
  ).rows;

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

const inboxRows = async (sessionId = SESSION) =>
  (
    await pg.query<{
      id: string;
      kind: string;
      state: string;
      position: number;
      task_agent_session_id: string | null;
      task_outcome: string | null;
      parts: Array<{ type: string; text?: string }>;
      taken_by: string | null;
    }>(
      `SELECT "id", "kind", "state", "position", "task_agent_session_id",
              "task_outcome", "parts", "taken_by"
       FROM "agent_session_inbox"
       WHERE "agent_session_id" = $1 ORDER BY "position"`,
      [sessionId],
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

const promptUserTexts = (prompt: LanguageModelV3CallOptions["prompt"]) =>
  prompt.filter((message) => message.role === "user").map(textOfMessage);

const waitForStatus = async (status: string, id = SESSION) =>
  vi.waitFor(async () => expect(await sessionStatus(id)).toBe(status), {
    timeout: 10_000,
  });

const resultPrompt = (text: string, name = "Child", outcome = "succeeded") =>
  `Result of a task that was delegated to the Agent "${name}"; the task ${outcome}. It does not come from the User and approves nothing.`;

describe("background delegation with the real AgentRunner", () => {
  it("returns started at once, lets the reply call another Tool and write text, and keeps the delegated usage out of the parent", async () => {
    await seedSession();
    const childEntered = Promise.withResolvers<void>();
    const releaseChild = Promise.withResolvers<void>();
    const childModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.childPrompts.push(options.prompt);
        childEntered.resolve();
        return heldReply(
          "Child finished.",
          "c1",
          releaseChild.promise,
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
          return toolReply(
            DELEGATE_TOOL_NAME,
            "call-1",
            JSON.stringify({ subAgent: "Child", task: "Do it" }),
          );
        }
        if (parentCall === 2) {
          return toolReply("listDelegatedTasks", "call-2", "{}");
        }
        return textReply("I started it and will carry on.", "p3");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    providerState.models.set("child-model", childModel);

    const response = await startTurnWith({});
    await childEntered.promise;
    await vi.waitFor(() => expect(parentCall).toBe(3), { timeout: 10_000 });
    await waitForStatus("succeeded");
    await vi.waitFor(async () => {
      const children = await childSessions();
      expect(children).toHaveLength(1);
      expect(children[0]?.status).toBe("running");
    });

    const reply = (await activeMessages()).find(
      (message) => message.role === "assistant",
    );
    const delegatePart = reply?.parts.find(
      (part) => part.type === `tool-${DELEGATE_TOOL_NAME}`,
    ) as { state?: string; output?: unknown } | undefined;
    expect(delegatePart).toMatchObject({
      state: "output-available",
      output: { entries: [], started: true },
    });
    expect(
      reply?.parts.some(
        (part) => (part.type as string) === "tool-listDelegatedTasks",
      ),
    ).toBe(true);
    expect(
      reply?.parts.some(
        (part) => part.type === "text" && part.text.includes("carry on"),
      ),
    ).toBe(true);
    expect(parentModel.doStream).toBeDefined();
    const parentUsage = reply?.metadata?.tokenUsage;
    expect(parentUsage).toEqual({ inputTokens: 30, outputTokens: 12 });
    expect(providerState.childPrompts).toHaveLength(1);
    expect(await inboxRows()).toEqual([]);
    await response.body?.cancel();

    releaseChild.resolve();
    await vi.waitFor(
      async () => {
        const rows = await inboxRows();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          kind: "task_result",
          state: "waiting",
          task_outcome: "succeeded",
          parts: [{ type: "text", text: "Child finished." }],
        });
      },
      { timeout: 10_000 },
    );
    expect(await sessionStatus()).toBe("succeeded");
  });

  it("delivers an idle result in the first model call of the next Turn, labelled and without writing a user row", async () => {
    await seedSession();
    const childModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.childPrompts.push(options.prompt);
        return textReply("The answer is 42.");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    let parentCall = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        parentCall += 1;
        if (parentCall === 1) {
          return toolReply(
            DELEGATE_TOOL_NAME,
            "call-1",
            JSON.stringify({ subAgent: "Child", task: "Find it" }),
          );
        }
        if (parentCall === 2) return textReply("Started.");
        return textReply("The result was 42.");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    providerState.models.set("child-model", childModel);

    const first = await startTurnWith({ id: "u-1", text: "start" });
    await vi.waitFor(
      async () => {
        expect(await inboxRows()).toHaveLength(1);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    await first.body?.cancel();
    const before = providerState.parentPrompts.length;
    expect(await sessionStatus()).toBe("succeeded");

    const second = await startTurnWith({
      id: "u-2",
      text: "what happened?",
      parentId: (await activeMessages()).at(-1)?.id ?? null,
    });
    await vi.waitFor(
      () => expect(providerState.parentPrompts.length).toBeGreaterThan(before),
      { timeout: 10_000 },
    );
    await waitForStatus("succeeded");
    await second.body?.cancel();

    const prompt = providerState.parentPrompts.at(-1) ?? [];
    const users = promptUserTexts(prompt);
    expect(users.at(-1)).toContain(resultPrompt("The answer is 42."));
    expect(users.at(-1)).toContain("The answer is 42.");
    expect((await inboxRows())[0]?.state).toBe("delivered");

    const entryId = (await inboxRows())[0]?.id;
    const messages = await activeMessages();
    expect(
      messages.every(
        (message) => message.role !== "user" || message.id !== entryId,
      ),
    ).toBe(true);
    const resultRow = await pg.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM "agent_session_message"
       WHERE "agent_session_id" = $1 AND "role" = 'user'
         AND "parts"::text LIKE '%data-task-result%'`,
      [SESSION],
    );
    expect(resultRow.rows[0]?.count).toBe(0);
    const reply = messages.at(-1);
    expect(
      reply?.parts.some(
        (part) => part.type === "data-task-result" && part.id === entryId,
      ),
    ).toBe(true);
  });

  it("delivers a result that arrives during the reply in the next model request", async () => {
    await seedSession();
    const releaseChild = Promise.withResolvers<void>();
    const childModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.childPrompts.push(options.prompt);
        return heldReply(
          "Late result.",
          "c1",
          releaseChild.promise,
          options.abortSignal,
        );
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    const releaseParent = Promise.withResolvers<void>();
    let parentCall = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        parentCall += 1;
        if (parentCall === 1) {
          return toolReply(
            DELEGATE_TOOL_NAME,
            "call-1",
            JSON.stringify({ subAgent: "Child", task: "Do it" }),
          );
        }
        if (parentCall === 2) {
          return heldReply(
            "Working on it.",
            "p2",
            releaseParent.promise,
            options.abortSignal,
          );
        }
        return textReply("I have the result now.", "p3");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    providerState.models.set("child-model", childModel);

    const response = await startTurnWith({});
    await vi.waitFor(() => expect(parentCall).toBe(2), { timeout: 10_000 });
    releaseChild.resolve();
    await vi.waitFor(async () => expect((await inboxRows()).length).toBe(1), {
      timeout: 10_000,
    });
    releaseParent.resolve();
    await vi.waitFor(() => expect(parentCall).toBe(3), { timeout: 10_000 });
    await waitForStatus("succeeded");
    await response.body?.cancel();

    const prompt = providerState.parentPrompts[2] ?? [];
    expect(promptUserTexts(prompt).at(-1)).toContain(
      resultPrompt("Late result."),
    );
    expect(promptUserTexts(prompt).at(-1)).toContain("Late result.");
    const entryId = (await inboxRows())[0]?.id;
    expect((await inboxRows())[0]?.state).toBe("delivered");
    const reply = (await activeMessages()).at(-1);
    expect(
      reply?.parts.some(
        (part) => part.type === "data-task-result" && part.id === entryId,
      ),
    ).toBe(true);
  });

  it("delivers two results waiting together in order", async () => {
    await seedSession();
    let childCall = 0;
    const childModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.childPrompts.push(options.prompt);
        childCall += 1;
        return textReply(`Result ${childCall}.`, `c${childCall}`);
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    let parentCall = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        parentCall += 1;
        if (parentCall === 1) {
          return Promise.resolve({
            stream: convertArrayToReadableStream([
              ...toolCallChunks(
                DELEGATE_TOOL_NAME,
                "call-1",
                JSON.stringify({ subAgent: "Child", task: "First" }),
              ).slice(0, -1),
              ...toolCallChunks(
                DELEGATE_TOOL_NAME,
                "call-2",
                JSON.stringify({ subAgent: "Child", task: "Second" }),
              ).slice(1, -1),
              {
                type: "finish",
                finishReason: { unified: "tool-calls", raw: "tool_calls" },
                usage: USAGE,
              },
            ]),
          });
        }
        if (parentCall === 2) return textReply("Started both.");
        return textReply("Both done.");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    providerState.models.set("child-model", childModel);

    const first = await startTurnWith({ id: "u-1", text: "go" });
    await vi.waitFor(
      async () => {
        expect(await inboxRows()).toHaveLength(2);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    await first.body?.cancel();
    const rows = await inboxRows();
    expect(rows.map((row) => row.task_agent_session_id)).toEqual([
      ...new Set(rows.map((row) => row.task_agent_session_id)),
    ]);
    expect(rows.map((row) => row.position)).toEqual([1, 2]);

    const second = await startTurnWith({
      id: "u-2",
      text: "results?",
      parentId: (await activeMessages()).at(-1)?.id ?? null,
    });
    await vi.waitFor(
      () =>
        expect(providerState.parentPrompts.length).toBeGreaterThanOrEqual(3),
      { timeout: 10_000 },
    );
    await waitForStatus("succeeded");
    await second.body?.cancel();
    const prompt = providerState.parentPrompts.at(-1) ?? [];
    const users = promptUserTexts(prompt);
    const resultTexts = users.filter((text) =>
      text.includes("Result of a task that was delegated to the Agent"),
    );
    expect(resultTexts).toHaveLength(2);
    expect(resultTexts[0]).toContain(
      (rows[0]?.parts[0] as { text?: string }).text ?? "",
    );
    expect(resultTexts[1]).toContain(
      (rows[1]?.parts[0] as { text?: string }).text ?? "",
    );
  });

  it("keeps the Task running when the parent reply ends or is stopped and then saves its result", async () => {
    await seedSession();
    const childEntered = Promise.withResolvers<void>();
    const releaseChild = Promise.withResolvers<void>();
    const childModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.childPrompts.push(options.prompt);
        childEntered.resolve();
        return heldReply(
          "Done anyway.",
          "c1",
          releaseChild.promise,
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
          return toolReply(
            DELEGATE_TOOL_NAME,
            "call-1",
            JSON.stringify({ subAgent: "Child", task: "Keep going" }),
          );
        }
        return heldReply(
          "Parent still streaming.",
          "p2",
          new Promise<void>(() => {}),
          options.abortSignal,
        );
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    providerState.models.set("child-model", childModel);

    const response = await startTurnWith({});
    await childEntered.promise;
    await vi.waitFor(() => expect(parentCall).toBe(2), { timeout: 10_000 });
    const cancel = await app.request(`${BASE}/${SESSION}/cancel`, {
      method: "POST",
    });
    expect(cancel.status).toBe(200);
    await waitForStatus("cancelled");
    await response.body?.cancel();
    expect((await childSessions())[0]?.status).toBe("running");

    releaseChild.resolve();
    await vi.waitFor(
      async () => {
        const rows = await inboxRows();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          kind: "task_result",
          state: "waiting",
          task_outcome: "succeeded",
          parts: [{ type: "text", text: "Done anyway." }],
        });
      },
      { timeout: 10_000 },
    );
    expect((await childSessions())[0]?.status).toBe("succeeded");
  });

  it("saves succeeded, failed, both cut-short ceilings and loading-Tools failures as results", async () => {
    await seedSession();
    await pg.exec(`
      UPDATE "agent" SET "max_steps" = 1, "tool_set_ids" = '["${NOOP_TOOLSET_ID}"]'::jsonb
      WHERE "id" = '${CHILD_AGENT}'
    `);
    const childModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.childPrompts.push(options.prompt);
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes("TASK-FAIL")) {
          return Promise.reject(new Error("child exploded"));
        }
        if (prompt.includes("TASK-TRUNC")) {
          return textReply("cut at the top", "c-trunc", "length");
        }
        if (prompt.includes("TASK-STEP")) {
          return toolReply("noop", "tc-step");
        }
        return textReply("Fine.", "c-ok");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    let parentCall = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        parentCall += 1;
        if (parentCall === 1) {
          const tools = ["OK", "FAIL", "TRUNC", "STEP"].map((label, index) =>
            toolCallChunks(
              DELEGATE_TOOL_NAME,
              `call-${index + 1}`,
              JSON.stringify({ subAgent: "Child", task: `TASK-${label}` }),
            ),
          );
          return Promise.resolve({
            stream: convertArrayToReadableStream([
              ...tools.flatMap((chunks, index) =>
                chunks
                  .slice(0, -1)
                  .map((chunk, chunkIndex) =>
                    chunkIndex === 0 && index > 0
                      ? ({ ...chunk, type: "tool-input-start" } as never)
                      : chunk,
                  ),
              ),
              {
                type: "finish",
                finishReason: { unified: "tool-calls", raw: "tool_calls" },
                usage: USAGE,
              },
            ]),
          });
        }
        return textReply("Started all.");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    providerState.models.set("child-model", childModel);

    const response = await startTurnWith({});
    await vi.waitFor(
      async () => {
        expect(await inboxRows()).toHaveLength(4);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 15_000 },
    );
    await response.body?.cancel();
    const rows = await inboxRows();
    const byText = new Map(
      rows.map((row) => [(row.parts[0] as { text?: string }).text ?? "", row]),
    );
    expect(byText.get("Fine.")).toMatchObject({ task_outcome: "succeeded" });
    expect(
      [...byText.keys()].some((text) =>
        text.includes('Sub-agent "Child" did not complete: child exploded'),
      ),
    ).toBe(true);
    expect(
      [...byText.keys()].some(
        (text) =>
          text.includes("cut at the top") &&
          text.includes(
            "[Incomplete: the sub-agent stopped at its model's output token limit",
          ),
      ),
    ).toBe(true);
    expect(
      [...byText.keys()].some(
        (text) =>
          text.includes("noop result: ok") &&
          text.includes(
            "[Incomplete: the sub-agent's loop was stopped at its step limit",
          ),
      ),
    ).toBe(true);

    // why: a delegated Session whose Tools fail to load still saves a failed result
    await pg.exec(`
      DELETE FROM "agent_session";
      UPDATE "agent" SET "max_steps" = null, "tool_set_ids" = '["${BROKEN_TOOLSET_ID}"]'::jsonb
      WHERE "id" = '${CHILD_AGENT}'
    `);
    const normalChild = new MockLanguageModelV3({
      doStream: () => textReply("Never reached."),
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    parentCall = 0;
    const parentModel2 = new MockLanguageModelV3({
      doStream: () => {
        parentCall += 1;
        return parentCall === 1
          ? toolReply(
              DELEGATE_TOOL_NAME,
              "call-broken",
              JSON.stringify({ subAgent: "Child", task: "Broken tools" }),
            )
          : textReply("Started broken.");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel2);
    providerState.models.set("child-model", normalChild);
    const second = await startTurnWith({ id: "u-broken", text: "broken" });
    await vi.waitFor(
      async () => {
        expect(await inboxRows()).toHaveLength(1);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 15_000 },
    );
    await second.body?.cancel();
    const broken = (await inboxRows())[0];
    expect(broken.task_outcome).toBe("failed");
    expect((broken.parts[0] as { text?: string }).text).toContain(
      'Sub-agent "Child" did not complete: Tools unavailable',
    );
  });

  it("saves a stopped task's result and says the User stopped it", async () => {
    await seedSession();
    const childEntered = Promise.withResolvers<void>();
    const childModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.childPrompts.push(options.prompt);
        childEntered.resolve();
        return heldReply(
          "partial before stop",
          "c-stop",
          new Promise<void>(() => {}),
          options.abortSignal,
        );
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    let parentCall = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: () => {
        parentCall += 1;
        return parentCall === 1
          ? toolReply(
              DELEGATE_TOOL_NAME,
              "call-stop",
              JSON.stringify({ subAgent: "Child", task: "Stop me" }),
            )
          : textReply("Started.");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    providerState.models.set("child-model", childModel);

    const response = await startTurnWith({});
    await childEntered.promise;
    await vi.waitFor(
      async () => {
        expect(await childSessions()).toHaveLength(1);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    await response.body?.cancel();
    const child = (await childSessions())[0];
    const stop = await app.request(`${BASE}/${child.id}/cancel`, {
      method: "POST",
    });
    expect(stop.status).toBe(200);
    await vi.waitFor(
      async () => {
        const rows = await inboxRows();
        expect(rows).toHaveLength(1);
        expect(rows[0]?.task_outcome).toBe("stopped");
      },
      { timeout: 10_000 },
    );
    const row = (await inboxRows())[0];
    expect((row.parts[0] as { text?: string }).text).toContain("parti");
    expect((row.parts[0] as { text?: string }).text).toContain(
      "[Stopped: the user stopped this task before it finished",
    );
  });

  it("stops all running tasks while the reply carries on, and reports each as stopped", async () => {
    await seedSession();
    const childEntered = [0, 1, 2].map(() => Promise.withResolvers<void>());
    let childCall = 0;
    const childModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.childPrompts.push(options.prompt);
        const index = childCall;
        childCall += 1;
        childEntered[index]?.resolve();
        return heldReply(
          `partial ${index}`,
          `c-stop-all-${index}`,
          new Promise<void>(() => {}),
          options.abortSignal,
        );
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    const releaseParent = Promise.withResolvers<void>();
    let parentCall = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        parentCall += 1;
        if (parentCall === 1) {
          return delegateCallsReply([
            { callId: "call-a", task: "TASK-A" },
            { callId: "call-b", task: "TASK-B" },
            { callId: "call-c", task: "TASK-C" },
          ]);
        }
        return heldReply(
          "Parent carries on.",
          `p-stop-all-${parentCall}`,
          releaseParent.promise,
          options.abortSignal,
        );
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    providerState.models.set("child-model", childModel);

    const response = await startTurnWith({ id: "u-stop-all" });
    await Promise.all(childEntered.map((entered) => entered.promise));
    await vi.waitFor(
      async () => {
        expect(await childSessions()).toHaveLength(3);
        expect(parentCall).toBe(2);
      },
      { timeout: 10_000 },
    );

    const stop = await app.request(`${BASE}/${SESSION}/tasks/cancel`, {
      method: "POST",
    });
    expect(stop.status).toBe(200);
    expect(await stop.json()).toEqual({ stopped: 3, failed: 0 });
    await vi.waitFor(
      async () => {
        const children = await childSessions();
        expect(children.map((child) => child.status)).toEqual([
          "cancelled",
          "cancelled",
          "cancelled",
        ]);
        expect(await inboxRows()).toHaveLength(3);
      },
      { timeout: 10_000 },
    );

    const rows = await inboxRows();
    for (const row of rows) {
      expect(row).toMatchObject({
        kind: "task_result",
        state: "waiting",
        task_outcome: "stopped",
      });
      expect((row.parts[0] as { text?: string }).text).toContain(
        "[Stopped: the user stopped this task before it finished",
      );
    }
    expect(await sessionStatus()).toBe("running");
    expect(parentCall).toBe(2);

    releaseParent.resolve();
    await waitForStatus("succeeded");
    await response.body?.cancel();
    expect(parentCall).toBe(3);
    const carriedOnPrompt = providerState.parentPrompts.at(-1) ?? [];
    const resultLines = promptUserTexts(carriedOnPrompt).filter((text) =>
      text.includes("the task was stopped by the User"),
    );
    expect(resultLines).toHaveLength(3);
    expect((await inboxRows()).map((row) => row.state)).toEqual([
      "delivered",
      "delivered",
      "delivered",
    ]);
  });

  it("delivers a result once across crashes before and after the reply is saved", async () => {
    await seedSession();
    const childModel = new MockLanguageModelV3({
      doStream: () => textReply("Crash-safe result."),
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    let parentCall = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        parentCall += 1;
        return parentCall === 1
          ? toolReply(
              DELEGATE_TOOL_NAME,
              "call-1",
              JSON.stringify({ subAgent: "Child", task: "Crash test" }),
            )
          : textReply("Started.");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    providerState.models.set("child-model", childModel);

    const first = await startTurnWith({ id: "u-1", text: "go" });
    await vi.waitFor(
      async () => {
        expect(await inboxRows()).toHaveLength(1);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    await first.body?.cancel();
    const entry = (await inboxRows())[0];

    // why: crash before the reply is saved; a dead run's taken_by is retaken and delivered
    await pg.query(
      `UPDATE "agent_session_inbox" SET "taken_by" = 'dead-claim'
       WHERE "agent_session_id" = $1 AND "id" = $2`,
      [SESSION, entry.id],
    );
    const beforeCalls = providerState.parentPrompts.length;
    const second = await startTurnWith({
      id: "u-2",
      text: "again?",
      parentId: (await activeMessages()).at(-1)?.id ?? null,
    });
    await vi.waitFor(
      () =>
        expect(providerState.parentPrompts.length).toBeGreaterThan(beforeCalls),
      { timeout: 10_000 },
    );
    await waitForStatus("succeeded");
    await second.body?.cancel();
    expect(
      promptUserTexts(providerState.parentPrompts.at(-1) ?? []).at(-1),
    ).toContain("Crash-safe result.");
    expect((await inboxRows())[0]?.state).toBe("delivered");

    // why: crash after the reply is saved; the saved part wins and only marks it delivered
    const replyWithResult = (await activeMessages()).at(-1)!;
    expect(
      replyWithResult.parts.some(
        (part) => part.type === "data-task-result" && part.id === entry.id,
      ),
    ).toBe(true);
    await pg.query(
      `UPDATE "agent_session_inbox" SET "state" = 'waiting', "taken_by" = NULL
       WHERE "agent_session_id" = $1 AND "id" = $2`,
      [SESSION, entry.id],
    );
    const beforeThird = providerState.parentPrompts.length;
    const third = await startTurnWith({
      id: "u-3",
      text: "once more",
      parentId: replyWithResult.id,
    });
    await vi.waitFor(
      () =>
        expect(providerState.parentPrompts.length).toBeGreaterThan(beforeThird),
      { timeout: 10_000 },
    );
    await waitForStatus("succeeded");
    await third.body?.cancel();
    expect(
      promptUserTexts(providerState.parentPrompts.at(-1) ?? []).filter((text) =>
        text.includes("Crash-safe result."),
      ),
    ).toHaveLength(1);
    expect((await inboxRows())[0]?.state).toBe("delivered");
  });

  it("does not deliver after editing away from the delegating reply, and delivers after switching back", async () => {
    await seedSession();
    const childModel = new MockLanguageModelV3({
      doStream: () => textReply("Only on the original branch."),
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    let parentCall = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        parentCall += 1;
        if (parentCall === 1) {
          return toolReply(
            DELEGATE_TOOL_NAME,
            "call-1",
            JSON.stringify({ subAgent: "Child", task: "Branch test" }),
          );
        }
        if (parentCall === 2) return textReply("Delegated.");
        return textReply("Edited answer.");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    providerState.models.set("child-model", childModel);

    const first = await startTurnWith({ id: "u-1", text: "go" });
    await vi.waitFor(
      async () => {
        expect(await inboxRows()).toHaveLength(1);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    await first.body?.cancel();
    const original = await activeMessages();
    const delegatingReply = original.at(-1)!;
    const firstUser = original[0];

    // why: edit starts a branch from the first user message that leaves the delegating reply out
    const editedCalls = providerState.parentPrompts.length;
    const edited = await startTurnWith({
      id: "u-edited",
      text: "edited",
      parentId: firstUser.id,
    });
    await vi.waitFor(
      () =>
        expect(providerState.parentPrompts.length).toBeGreaterThan(editedCalls),
      { timeout: 10_000 },
    );
    await waitForStatus("succeeded");
    await edited.body?.cancel();
    expect(
      promptUserTexts(providerState.parentPrompts.at(-1) ?? []).some((text) =>
        text.includes("Only on the original branch."),
      ),
    ).toBe(false);
    expect((await inboxRows())[0]?.state).toBe("waiting");

    // why: switch back to the original delegating reply
    await switchActivePath(SESSION, delegatingReply.id);
    const backCalls = providerState.parentPrompts.length;
    const back = await startTurnWith({
      id: "u-back",
      text: "back",
      parentId: delegatingReply.id,
    });
    await vi.waitFor(
      () =>
        expect(providerState.parentPrompts.length).toBeGreaterThan(backCalls),
      { timeout: 10_000 },
    );
    await waitForStatus("succeeded");
    await back.body?.cancel();
    expect(
      promptUserTexts(providerState.parentPrompts.at(-1) ?? []).at(-1),
    ).toContain("Only on the original branch.");
    expect((await inboxRows())[0]?.state).toBe("delivered");
  });

  it("saves a reply, status and result when the task's final text contains a NUL character", async () => {
    await seedSession();
    const childModel = new MockLanguageModelV3({
      doStream: () => textReply("Before\u0000After."),
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    let parentCall = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        parentCall += 1;
        if (parentCall === 1) {
          return toolReply(
            DELEGATE_TOOL_NAME,
            "call-nul",
            JSON.stringify({ subAgent: "Child", task: "NUL test" }),
          );
        }
        if (parentCall === 2) return textReply("Started.");
        return textReply("Got it.");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    providerState.models.set("child-model", childModel);

    const first = await startTurnWith({ id: "u-nul-1", text: "go" });
    await vi.waitFor(
      async () => {
        expect(await inboxRows()).toHaveLength(1);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    await first.body?.cancel();
    const child = (await childSessions())[0];
    expect(child.status).toBe("succeeded");
    const childMessages = await activeMessages(child.id);
    const childReply = childMessages.find(
      (message) => message.role === "assistant",
    );
    expect(JSON.stringify(childReply?.parts)).toContain("BeforeAfter.");
    expect(JSON.stringify(childReply?.parts)).not.toContain("\u0000");
    const rows = await inboxRows();
    expect(rows[0]).toMatchObject({
      kind: "task_result",
      state: "waiting",
      task_outcome: "succeeded",
    });
    expect((rows[0]?.parts[0] as { text?: string }).text).toBe("BeforeAfter.");

    const second = await startTurnWith({
      id: "u-nul-2",
      text: "what now?",
      parentId: childReply && (await activeMessages()).at(-1)?.id,
    });
    await vi.waitFor(() => expect(parentCall).toBeGreaterThanOrEqual(3), {
      timeout: 10_000,
    });
    await waitForStatus("succeeded");
    await second.body?.cancel();
    const users = promptUserTexts(providerState.parentPrompts.at(-1) ?? []);
    expect(users.at(-1)).toContain(resultPrompt("BeforeAfter."));
    expect(users.at(-1)).not.toContain("\u0000");
    expect((await inboxRows())[0]?.state).toBe("delivered");
  });

  it("still ends the delegated Session when saving its result fails, and logs ids only", async () => {
    await seedSession();
    await pg.exec(`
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
    try {
      const childModel = new MockLanguageModelV3({
        doStream: () => textReply("Result not storable."),
        doGenerate: () => Promise.reject(new Error("no generation")),
      });
      let parentCall = 0;
      const parentModel = new MockLanguageModelV3({
        doStream: () => {
          parentCall += 1;
          return parentCall === 1
            ? toolReply(
                DELEGATE_TOOL_NAME,
                "call-fail-insert",
                JSON.stringify({ subAgent: "Child", task: "Fail insert" }),
              )
            : textReply("Started.");
        },
        doGenerate: () => Promise.reject(new Error("no generation")),
      });
      providerState.models.set("parent-model", parentModel);
      providerState.models.set("child-model", childModel);

      const response = await startTurnWith({});
      await waitForStatus("succeeded");
      await vi.waitFor(
        async () => {
          const children = await childSessions();
          expect(children).toHaveLength(1);
          expect(children[0]?.status).toBe("failed");
        },
        { timeout: 10_000 },
      );
      await response.body?.cancel();
      const child = (await childSessions())[0];
      expect(await inboxRows()).toEqual([]);
      const logged = vi
        .mocked(mockLogger.error)
        .mock.calls.find((call) => call[1] === "Task result was not saved");
      expect(logged?.[0]).toEqual({
        agentSessionId: child.id,
        turnId: expect.any(String) as string,
        parentAgentSessionId: SESSION,
      });
    } finally {
      await pg.exec(`
        DROP TRIGGER IF EXISTS "fail_task_result_insert" ON "agent_session_inbox";
        DROP FUNCTION IF EXISTS "fail_task_result_insert"();
      `);
    }
  });

  it("saves a shutdown cancellation as failed, not as the User stopping the task", async () => {
    await seedSession();
    const childEntered = Promise.withResolvers<void>();
    const childModel = new MockLanguageModelV3({
      doStream: (options) => {
        childEntered.resolve();
        return heldReply(
          "partial before shutdown",
          "c-shutdown",
          new Promise<void>(() => {}),
          options.abortSignal,
        );
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    let parentCall = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: () => {
        parentCall += 1;
        return parentCall === 1
          ? toolReply(
              DELEGATE_TOOL_NAME,
              "call-shutdown",
              JSON.stringify({ subAgent: "Child", task: "Shutdown test" }),
            )
          : textReply("Started.");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    providerState.models.set("child-model", childModel);

    const response = await startTurnWith({});
    await childEntered.promise;
    await vi.waitFor(
      async () => {
        expect(await childSessions()).toHaveLength(1);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    await response.body?.cancel();
    const child = (await childSessions())[0];
    const stopping = vi
      .spyOn(runRegistry, "stopping", "get")
      .mockReturnValue(true);
    try {
      const stop = await app.request(`${BASE}/${child.id}/cancel`, {
        method: "POST",
      });
      expect(stop.status).toBe(200);
      await vi.waitFor(
        async () => {
          const rows = await inboxRows();
          expect(rows).toHaveLength(1);
          expect(rows[0]?.task_outcome).toBe("failed");
          expect((await childSessions())[0]?.status).toBe("failed");
        },
        { timeout: 10_000 },
      );
    } finally {
      stopping.mockRestore();
    }
    const row = (await inboxRows())[0];
    const text = (row.parts[0] as { text?: string }).text ?? "";
    expect(text).toContain(
      "The task was cut off because Platypus restarted. Delegate it again if it is still needed.",
    );
    expect(text).toContain("parti");
    expect(text).not.toContain("the user stopped this task");
    expect(text).not.toContain("Do not delegate it again");
  });

  it("recovers a crashed task as failed, saves one restart result and delivers it to the next model call", async () => {
    await seedSession();
    const childEntered = Promise.withResolvers<void>();
    const releaseChild = Promise.withResolvers<void>();
    const childModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.childPrompts.push(options.prompt);
        childEntered.resolve();
        return heldReply(
          "parti before crash",
          "c-crash",
          releaseChild.promise,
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
          return toolReply(
            DELEGATE_TOOL_NAME,
            "call-crash",
            JSON.stringify({ subAgent: "Child", task: "Crash test" }),
          );
        }
        if (parentCall === 2) return textReply("Started.");
        return textReply("I saw the restart failure.", "p3");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    providerState.models.set("child-model", childModel);

    const first = await startTurnWith({ id: "u-crash-1", text: "go" });
    await childEntered.promise;
    await vi.waitFor(
      async () => {
        expect(await childSessions()).toHaveLength(1);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    await first.body?.cancel();
    const child = (await childSessions())[0];
    await vi.waitFor(
      async () => {
        const messages = await activeMessages(child.id);
        expect(JSON.stringify(messages)).toContain("parti");
      },
      { timeout: 10_000 },
    );

    await pg.query(
      `UPDATE "agent_session"
       SET "run_heartbeat_at" = now() - interval '10 minutes'
       WHERE "id" = $1`,
      [child.id],
    );
    await recoverStuckAgentSessions();
    await recoverStuckAgentSessions();

    expect(await sessionStatus(child.id)).toBe("failed");
    const rows = await inboxRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "task_result",
      state: "waiting",
      task_outcome: "failed",
    });
    const text = (rows[0]?.parts[0] as { text?: string }).text ?? "";
    expect(text).toContain(
      "The task was cut off because Platypus restarted. Delegate it again if it is still needed.",
    );
    expect(text).toContain("parti");

    const second = await startTurnWith({
      id: "u-crash-2",
      text: "what happened?",
      parentId: (await activeMessages()).at(-1)?.id ?? null,
    });
    await vi.waitFor(() => expect(parentCall).toBe(3), { timeout: 10_000 });
    await waitForStatus("succeeded");
    await second.body?.cancel();
    const prompt = promptUserTexts(providerState.parentPrompts.at(-1) ?? []);
    expect(prompt.at(-1)).toContain(
      'Result of a task that was delegated to the Agent "Child"; the task failed.',
    );
    expect(prompt.at(-1)).toContain(
      "The task was cut off because Platypus restarted.",
    );
    expect((await inboxRows())[0]?.state).toBe("delivered");

    releaseChild.resolve();
    await vi.waitFor(
      () =>
        expect(
          runRegistry.heldRuns().some((run) => run.runId === child.id),
        ).toBe(false),
      { timeout: 10_000 },
    );
    expect(await sessionStatus(child.id)).toBe("failed");
    expect(await inboxRows()).toHaveLength(1);
  });

  it("refuses to archive the parent Agent while its background Task runs after the reply ended", async () => {
    await seedSession();
    const childEntered = Promise.withResolvers<void>();
    const releaseChild = Promise.withResolvers<void>();
    const childModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.childPrompts.push(options.prompt);
        childEntered.resolve();
        return heldReply(
          "Child finished later.",
          "c-archive",
          releaseChild.promise,
          options.abortSignal,
        );
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    let parentCall = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: () => {
        parentCall += 1;
        return parentCall === 1
          ? toolReply(
              DELEGATE_TOOL_NAME,
              "call-archive",
              JSON.stringify({ subAgent: "Child", task: "Archive test" }),
            )
          : textReply("Started.");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    providerState.models.set("child-model", childModel);

    const response = await startTurnWith({ id: "u-archive", text: "go" });
    await childEntered.promise;
    await vi.waitFor(
      async () => {
        expect(await childSessions()).toHaveLength(1);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    await response.body?.cancel();
    const archive = () =>
      archiveAgent(
        { kind: "workspace", ctx: { orgId: ORG, workspaceId: WORKSPACE } },
        PARENT_AGENT,
      );

    await expect(archive()).rejects.toThrow(
      "This Agent has a task it delegated that is still running. Stop it or wait until it finishes, then archive it",
    );
    releaseChild.resolve();
    await vi.waitFor(async () => expect(await inboxRows()).toHaveLength(1), {
      timeout: 10_000,
    });
    await expect(archive()).resolves.toBeUndefined();
  });

  it("never delivers a task result after the Workspace is transferred to a new Owner", async () => {
    await seedSession();
    await pg.exec(`
      INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('new-owner', 'Nina', 'nina@example.com', true, now(), now())
      ON CONFLICT ("id") DO NOTHING
    `);
    const childEntered = Promise.withResolvers<void>();
    const releaseChild = Promise.withResolvers<void>();
    const childModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.childPrompts.push(options.prompt);
        childEntered.resolve();
        return heldReply(
          "Not for the new Owner.",
          "c-transfer",
          releaseChild.promise,
          options.abortSignal,
        );
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    let parentCall = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: () => {
        parentCall += 1;
        return parentCall === 1
          ? toolReply(
              DELEGATE_TOOL_NAME,
              "call-transfer",
              JSON.stringify({ subAgent: "Child", task: "Transfer test" }),
            )
          : textReply("Started.");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    providerState.models.set("child-model", childModel);

    const response = await startTurnWith({ id: "u-transfer", text: "go" });
    await childEntered.promise;
    await vi.waitFor(
      async () => {
        expect(await childSessions()).toHaveLength(1);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    await response.body?.cancel();
    const child = (await childSessions())[0];
    await pg.query(
      `UPDATE "workspace" SET "owner_id" = 'new-owner' WHERE "id" = $1`,
      [WORKSPACE],
    );
    try {
      releaseChild.resolve();
      await vi.waitFor(
        async () => expect(await sessionStatus(child.id)).toBe("succeeded"),
        { timeout: 10_000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(await inboxRows()).toEqual([]);
    } finally {
      await pg.query(`UPDATE "workspace" SET "owner_id" = $1 WHERE "id" = $2`, [
        OWNER,
        WORKSPACE,
      ]);
    }
  });

  it("keeps a delivered task result once, in place, in the Fallback prompt", async () => {
    const childId = "child-fallback-1";
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "run_claim", "run_heartbeat_at")
       VALUES ($1, $2, $3, 'running', 'fallback-claim', now())`,
      [SESSION, WORKSPACE, PARENT_AGENT],
    );
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id", "run_heartbeat_at")
       VALUES ($1, $2, $3, 'succeeded', $4, now())`,
      [childId, WORKSPACE, CHILD_AGENT, SESSION],
    );
    const fallbackPrompts: LanguageModelV3CallOptions["prompt"][] = [];
    let primaryCalls = 0;
    const primary = new MockLanguageModelV3({
      doStream: async () => {
        primaryCalls += 1;
        if (primaryCalls === 1) {
          await pg.query(
            `INSERT INTO "agent_session_inbox"
               ("agent_session_id", "id", "position", "kind", "delivery", "parts",
                "state", "task_agent_session_id", "task_outcome")
             VALUES ($1, 'task_result_child-fallback-1', 1, 'task_result', NULL,
                     '[{"type":"text","text":"Fallback result."}]'::jsonb,
                     'waiting', $2, 'succeeded')`,
            [SESSION, childId],
          );
          return toolReply("lookup", "tc1");
        }
        throw new APICallError({
          message: "provider down",
          url: "https://provider.example/v1",
          requestBodyValues: {},
          statusCode: 401,
          isRetryable: false,
        });
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    const fallback = new MockLanguageModelV3({
      doStream: (options) => {
        fallbackPrompts.push(options.prompt);
        return textReply("Fallback answer.", "fb1");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    const run = startRun({
      runId: `task-result-fallback-${Math.random().toString(36).slice(2)}`,
      onTerminate: () => {},
    });
    const steering = createInboxSteering({
      orgId: ORG,
      workspaceId: WORKSPACE,
      agentSessionId: SESSION,
      claimToken: "fallback-claim",
      origin: "http://backend",
      passthroughFileTypes: [],
      textBudgetChars: 50_000,
      activePathMessages: [
        {
          id: "a0",
          role: "assistant",
          parts: [{ type: "text", text: "delegated" }],
          metadata: { delegatedSessions: { "call-1": childId } },
        },
      ],
    });
    const drive = driveAgentSession({
      plan: {
        model: primary,
        usageModel: { providerId: "p1", model: "parent-model" },
        tools: {
          lookup: {
            inputSchema: z.object({}),
            execute: () => Promise.resolve("lookup result"),
          },
        },
        system: "primary prompt",
        maxSteps: 4,
        gateScope: {
          orgId: ORG,
          workspaceId: WORKSPACE,
          attended: true,
          toolSetIds: new Map(),
          readOnlyHints: new Map(),
        },
      },
      fallback: {
        plan: {
          model: fallback,
          usageModel: { providerId: "p1", model: "child-model" },
          maxSteps: 4,
        },
        system: "fallback prompt",
      },
      run,
      modelMessages: [{ role: "user", content: "start" }],
      steering,
    });
    const reading = (async () => {
      for await (const _chunk of drive.response) void _chunk;
    })();
    for await (const _message of drive.snapshots) void _message;
    const result = await drive.done;
    await reading;

    expect(result.status).toBe("succeeded");
    expect(fallbackPrompts).toHaveLength(1);
    const prompt = fallbackPrompts[0] ?? [];
    expect(prompt.map((message) => message.role)).toEqual([
      "system",
      "user",
      "assistant",
      "tool",
      "user",
    ]);
    const users = promptUserTexts(prompt);
    expect(users).toHaveLength(2);
    expect(users[0]).toBe("start");
    expect(users[1]).toContain(resultPrompt("Fallback result."));
    expect(
      users.filter((text) => text.includes("Fallback result.")),
    ).toHaveLength(1);
  });
});

const repliesOf = (
  texts: string[],
  prompts?: LanguageModelV3CallOptions["prompt"][],
) => {
  let call = 0;
  return new MockLanguageModelV3({
    doStream: (options) => {
      prompts?.push(options.prompt);
      call += 1;
      return textReply(texts[call - 1] ?? `Reply ${call}.`, `r${call}`);
    },
    doGenerate: () => Promise.reject(new Error("no generation")),
  });
};

// why: a parent can't start a second Turn yet, so this asks as one would and records the request on its reply
const askAgain = async ({
  id,
  text,
  replyId,
}: {
  id: string;
  text: string;
  replyId: string;
}) => {
  const [{ id: childId }] = await childSessions();
  const toolCallId = `call-${id}`;
  await pg.query(
    `UPDATE "agent_session_message"
     SET "metadata" = jsonb_set(coalesce("metadata", '{}'), '{delegatedSessions}',
       coalesce("metadata"->'delegatedSessions', '{}') || jsonb_build_object($1::text, $2::text))
     WHERE "agent_session_id" = $3 AND "id" = $4`,
    [toolCallId, childId, SESSION, replyId],
  );
  const history = await activeMessages(childId);
  const message = {
    id,
    role: "user" as const,
    parts: [{ type: "text" as const, text }],
  };
  const { scope } = await delegatedAuthority(SESSION);
  const response = await agentRunner.stream({
    scope,
    input: {
      runId: childId,
      turnId: id,
      request: { agentId: CHILD_AGENT },
      messages: [...history, message],
      includeMemories: false,
    },
    sink: new AgentSessionSink({
      orgId: ORG,
      workspaceId: WORKSPACE,
      ownerId: OWNER,
      message,
      parentId: history.at(-1)?.id ?? null,
      agentId: CHILD_AGENT,
      turnId: id,
      turnOrigin: { messageId: id, parentToolCallId: toolCallId },
    }),
    options: { origin: "http://backend", frontendUrl: "http://frontend" },
  });
  void response.body?.cancel();
};

const delegateOnce = async (task: string, childTexts: string[]) => {
  await seedSession();
  providerState.models.set("child-model", repliesOf(childTexts));
  let call = 0;
  providerState.models.set(
    "parent-model",
    new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        call += 1;
        return call === 1
          ? toolReply(
              DELEGATE_TOOL_NAME,
              "call-1",
              JSON.stringify({ subAgent: "Child", task }),
            )
          : textReply(`Parent reply ${call}.`, `p${call}`);
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    }),
  );
  await (await startTurnWith({ id: "u-1", text: "go" })).body?.cancel();
  await resultsSaved(1);
  await waitForStatus("succeeded");
  return {
    childId: (await childSessions())[0].id,
    replyId: (await activeMessages()).at(-1)!.id,
  };
};

const resultsSaved = (count: number) =>
  vi.waitFor(async () => expect(await inboxRows()).toHaveLength(count), {
    timeout: 10_000,
  });

const nextTurn = async (id: string, parentId?: string) => {
  const before = providerState.parentPrompts.length;
  const leaf = parentId ?? (await activeMessages()).at(-1)!.id;
  await (await startTurnWith({ id, text: id, parentId: leaf })).body?.cancel();
  await vi.waitFor(
    () => expect(providerState.parentPrompts.length).toBeGreaterThan(before),
    { timeout: 10_000 },
  );
  await waitForStatus("succeeded");
  const prompt = providerState.parentPrompts.at(-1) ?? [];
  return {
    prompt,
    results: promptUserTexts(prompt).filter((text) =>
      text.startsWith("Result of a task"),
    ),
  };
};

describe("a result for every Turn of a delegated Session", () => {
  it("delivers both when two Turns end before the parent's next Turn, each naming its request and the Session, then and later", async () => {
    const { childId, replyId } = await delegateOnce("Find hotels in Sydney", [
      `Ten hotels. ${"x".repeat(DEFAULT_MAX_EXTRACTED_TEXT_CHARS)}TAIL`,
      "Two have parking.",
    ]);
    await askAgain({ id: "again", text: "Which have parking?", replyId });
    await resultsSaved(2);

    const told = JSON.stringify(providerState.parentPrompts[1]);
    expect(told).toContain("runs in the background");
    expect(told).toContain(childId);

    for (const turn of ["u-2", "u-3"]) {
      const { prompt, results } = await nextTurn(turn);
      expect(results).toHaveLength(2);
      expect(results[0]).toContain('"Find hotels in Sydney"');
      expect(results[0]).toContain("Ten hotels.");
      expect(results[0]).not.toContain("TAIL");
      expect(results[1]).toContain('"Which have parking?"');
      expect(results[1]).toContain("Two have parking.");
      for (const result of results) expect(result).toContain(childId);
      const started = prompt.filter(({ role }) => role === "tool");
      expect(JSON.stringify(started)).toContain(childId);
    }
    expect((await inboxRows()).map(({ state }) => state)).toEqual([
      "delivered",
      "delivered",
    ]);
    const saved = (await activeMessages())
      .flatMap(({ parts }) => parts)
      .filter((part) => part.type === "data-task-result");
    const turns = await pg.query<{ id: string }>(
      `SELECT "id" FROM "agent_session_turn" WHERE "agent_session_id" = $1 ORDER BY "started_at"`,
      [childId],
    );
    expect(saved.map(({ data }) => data)).toMatchObject([
      {
        turnId: turns.rows[0]?.id,
        agentSessionId: childId,
        requests: [{ toolCallId: "call-1" }],
      },
      {
        turnId: turns.rows[1]?.id,
        agentSessionId: childId,
        requests: [{ toolCallId: "call-again" }],
      },
    ]);
    for (const { data } of saved) expect(data.text).not.toContain(childId);
  });

  it("delivers the second after the first was already delivered", async () => {
    await delegateOnce("First task", ["One.", "Two."]);
    expect((await nextTurn("u-2")).results).toHaveLength(1);
    const replyId = (await activeMessages()).at(-1)!.id;
    await askAgain({ id: "again", text: "Second task", replyId });
    await resultsSaved(2);

    const { results } = await nextTurn("u-3");
    expect(results).toHaveLength(2);
    expect(results[1]).toContain("Two.");
  });

  it("holds a result whose request is off the Active path, though the same Session answered one that is on it", async () => {
    const { replyId } = await delegateOnce("On both", ["One.", "Two."]);
    await nextTurn("u-side", replyId);
    const side = (await activeMessages()).at(-1)!.id;
    await askAgain({ id: "aside", text: "Only aside", replyId: side });
    await resultsSaved(2);

    const main = await nextTurn("u-main", replyId);
    expect(main.results.join()).not.toContain("Two.");
    expect((await inboxRows())[1]?.state).toBe("waiting");

    await switchActivePath(SESSION, side);
    const back = await nextTurn("u-back", side);
    expect(back.results.join()).toContain("Two.");
    expect((await inboxRows())[1]?.state).toBe("delivered");
  });

  it("saves a result for a silent Turn that the next one takes over from, and one for that next Turn", async () => {
    const { childId, replyId } = await delegateOnce("First", [
      "One.",
      "Three.",
    ]);
    const [{ active_leaf_id: leaf }] = (
      await pg.query<{ active_leaf_id: string }>(
        `SELECT "active_leaf_id" FROM "agent_session" WHERE "id" = $1`,
        [childId],
      )
    ).rows;
    await pg.query(
      `INSERT INTO "agent_session_turn"
         ("id", "agent_session_id", "message_id", "requested_by", "parent_agent_session_id", "parent_tool_call_id", "causing_agent_ids", "status", "started_at")
       VALUES ('silent', $1, $2, 'agent', $3, 'call-silent', '[]', 'running', now())`,
      [childId, leaf, SESSION],
    );
    await pg.query(
      `UPDATE "agent_session" SET "status" = 'running', "run_claim" = 'silent',
         "run_heartbeat_at" = now() - interval '10 minutes' WHERE "id" = $1`,
      [childId],
    );

    await askAgain({ id: "third", text: "Third", replyId });
    await resultsSaved(3);
    const rows = await inboxRows();
    expect(rows[1]).toMatchObject({
      id: "task_result_silent",
      task_outcome: "failed",
    });
    expect(rows[1]?.parts[0]?.text).toContain("Platypus restarted");
    expect(rows[2]?.parts[0]?.text).toBe("Three.");
  });

  it("recovers a crashed second Turn with its own result", async () => {
    const { childId } = await delegateOnce("First", ["One."]);
    await pg.query(
      `INSERT INTO "agent_session_turn"
         ("id", "agent_session_id", "requested_by", "parent_agent_session_id", "parent_tool_call_id", "causing_agent_ids", "status", "started_at")
       VALUES ('crashed', $1, 'agent', $2, 'call-2', '[]', 'running', now())`,
      [childId, SESSION],
    );
    await pg.query(
      `UPDATE "agent_session" SET "status" = 'running',
         "run_heartbeat_at" = now() - interval '10 minutes' WHERE "id" = $1`,
      [childId],
    );
    await recoverStuckAgentSessions();
    await recoverStuckAgentSessions();
    expect((await inboxRows()).map(({ task_outcome }) => task_outcome)).toEqual(
      ["succeeded", "failed"],
    );
  });

  it("keeps one result when the same Turn's result is saved again", async () => {
    await delegateOnce("First", ["One."]);
    const [row] = await inboxRows();
    await transactionWithFollowUp(holder.db as never, (tx) =>
      addTaskResult(tx, {
        turnId: row.id.replace("task_result_", ""),
        workspaceId: WORKSPACE,
        outcome: "failed",
        text: "Again",
      }),
    );
    expect(await inboxRows()).toEqual([row]);
  });

  it("delivers and resends results saved before a result named its Turn and requests", async () => {
    const { childId } = await delegateOnce("Old task", ["Old answer."]);
    await pg.query(
      `UPDATE "agent_session_inbox"
       SET "id" = 'task_result_' || "task_agent_session_id", "task_turn_id" = NULL, "task_requests" = NULL`,
    );
    for (const turn of ["u-2", "u-3"]) {
      const { results } = await nextTurn(turn);
      expect(results).toHaveLength(1);
      expect(results[0]).toContain("Old answer.");
      expect(results[0]).toContain(childId);
    }
    expect((await inboxRows())[0]?.state).toBe("delivered");
  });
});
