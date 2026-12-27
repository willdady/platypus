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

const partsReply = (parts: LanguageModelV3StreamPart[]) =>
  Promise.resolve({
    stream: convertArrayToReadableStream<LanguageModelV3StreamPart>([
      { type: "stream-start", warnings: [] },
      ...parts,
      {
        type: "finish",
        finishReason: { unified: "stop", raw: "stop" },
        usage: USAGE,
      },
    ]),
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
const { startWaitingInboxTurns } = await import("./agent-session-inbox.ts");
const { startNextTurnFromInbox } =
  await import("./agent-session-inbox-start.ts");
const { loadActivePath } = await import("./agent-session-messages.ts");
const { insertTaskResultInboxEntry } = await import("./task-result.ts");
const { runRegistry } = await import("../runs/run-registry.ts");
const { default: app } = await import("../server.ts");
const { recoverStuckAgentSessions } =
  await import("./agent-session-run-lifecycle.ts");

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
  insertResults = true,
}: {
  providerType?: string;
  status?: string;
  lastTurnAt?: Date | null;
  tasks?: string[];
  insertResults?: boolean;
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
  if (insertResults) {
    for (const [index, taskId] of tasks.entries()) {
      await insertTaskResultInboxEntry(
        holder.db! as unknown as Parameters<
          typeof insertTaskResultInboxEntry
        >[0],
        {
          parentAgentSessionId: SESSION,
          workspaceId: WORKSPACE,
          taskAgentSessionId: taskId,
          outcome: "succeeded",
          text: `Task ${index + 1} result.`,
        },
      );
    }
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
      task_outcome: string | null;
    }>(
      `SELECT "id", "state", "kind", "position", "task_agent_session_id",
              "task_outcome"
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

type StoredMessageRow = {
  id: string;
  parent_id: string | null;
  role: string;
  parts: unknown;
  metadata: unknown;
};

const storedMessageRows = async () =>
  (
    await pg.query<StoredMessageRow>(
      `SELECT "id", "parent_id", "role", "parts", "metadata"
       FROM "agent_session_message"
       WHERE "agent_session_id" = $1
       ORDER BY "created_at", "id"`,
      [SESSION],
    )
  ).rows;

const storedMessageRow = async (id: string) => {
  const row = (await storedMessageRows()).find(
    (candidate) => candidate.id === id,
  );
  if (!row) throw new Error(`Missing message row ${id}`);
  return structuredClone(row);
};

const activeLeafId = async () =>
  (
    await pg.query<{ active_leaf_id: string | null }>(
      `SELECT "active_leaf_id" FROM "agent_session" WHERE "id" = $1`,
      [SESSION],
    )
  ).rows[0]?.active_leaf_id;

const insertResult = async (taskId: string, text: string) => {
  const saved = await insertTaskResultInboxEntry(
    holder.db! as unknown as Parameters<typeof insertTaskResultInboxEntry>[0],
    {
      parentAgentSessionId: SESSION,
      workspaceId: WORKSPACE,
      taskAgentSessionId: taskId,
      outcome: "succeeded",
      text,
    },
  );
  expect(saved).toBe(true);
};

const runAutomaticFromResult = async (taskId: string, text: string) => {
  await insertResult(taskId, text);
  const outcome = await startNextTurnFromInbox({
    agentSessionId: SESSION,
    workspaceId: WORKSPACE,
  });
  expect(outcome).toBe("started");
  await waitForStatus("succeeded");
  await vi.waitFor(async () => {
    expect(
      (await inboxRows()).find((row) => row.task_agent_session_id === taskId)
        ?.state,
    ).toBe("delivered");
  });
};

const expectParentChain = (
  rows: readonly StoredMessageRow[],
  ids: readonly string[],
) => {
  const byId = new Map(rows.map((row) => [row.id, row]));
  expect(rows).toHaveLength(ids.length);
  expect(byId.get(ids[0] ?? "")?.parent_id ?? null).toBeNull();
  for (let index = 1; index < ids.length; index += 1) {
    expect(byId.get(ids[index] ?? "")?.parent_id).toBe(ids[index - 1]);
  }
  return byId;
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

  it("keeps the path and earlier replies intact across two automatic replies in a row", async () => {
    await seedParentPath({
      tasks: ["child-1", "child-2"],
      insertResults: false,
    });
    let call = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        call += 1;
        return textReply(`Automatic reply ${call}.`, `p${call}`);
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);

    await runAutomaticFromResult("child-1", "First task result.");
    const afterFirst = await activeMessages();
    const auto1 = afterFirst.at(-1);
    if (!auto1) throw new Error("Expected the first automatic reply");
    expect(afterFirst.map((message) => message.id)).toEqual([
      "u-1",
      "a-1",
      auto1.id,
    ]);
    const a1Before = await storedMessageRow("a-1");
    const auto1Before = await storedMessageRow(auto1.id);

    await runAutomaticFromResult("child-2", "Second task result.");
    const afterSecond = await activeMessages();
    const auto2 = afterSecond.at(-1);
    if (!auto2) throw new Error("Expected the second automatic reply");
    expect(afterSecond.map((message) => message.id)).toEqual([
      "u-1",
      "a-1",
      auto1.id,
      auto2.id,
    ]);
    expect(new Set(afterSecond.map((message) => message.id)).size).toBe(4);
    const rows = await storedMessageRows();
    expectParentChain(
      rows,
      afterSecond.map((message) => message.id),
    );
    expect(await storedMessageRow("a-1")).toEqual(a1Before);
    expect(await storedMessageRow(auto1.id)).toEqual(auto1Before);
    const auto2Row = await storedMessageRow(auto2.id);
    expect(auto2Row.parent_id).toBe(auto1.id);
    expect(auto2Row.metadata).toMatchObject({ automatic: true });
    expect(
      auto2.parts.some(
        (part) =>
          part.type === "data-task-result" && part.id === "task_result_child-2",
      ),
    ).toBe(true);
    expect(
      auto1.parts.some(
        (part) =>
          part.type === "data-task-result" && part.id === "task_result_child-1",
      ),
    ).toBe(true);
  });

  it("keeps the path intact across three automatic replies in a row", async () => {
    await seedParentPath({
      tasks: ["child-1", "child-2", "child-3"],
      insertResults: false,
    });
    let call = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        call += 1;
        return textReply(`Automatic reply ${call}.`, `p${call}`);
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);

    const snapshots = new Map<string, StoredMessageRow>();
    const autoIds: string[] = [];
    for (let index = 1; index <= 3; index += 1) {
      await runAutomaticFromResult(`child-${index}`, `Task ${index} result.`);
      const messages = await activeMessages();
      autoIds.push(messages.at(-1)!.id);
      for (const [id, before] of snapshots) {
        expect(await storedMessageRow(id)).toEqual(before);
      }
      for (const message of messages) {
        if (!snapshots.has(message.id)) {
          snapshots.set(message.id, await storedMessageRow(message.id));
        }
      }
    }
    const messages = await activeMessages();
    expect(messages.map((message) => message.id)).toEqual([
      "u-1",
      "a-1",
      ...autoIds,
    ]);
    const rows = await storedMessageRows();
    expectParentChain(
      rows,
      messages.map((message) => message.id),
    );
    expect(new Set(messages.map((message) => message.id)).size).toBe(5);
  });

  it("starts ten automatic replies from results by default and the eleventh waits", async () => {
    const tasks = Array.from(
      { length: 11 },
      (_, index) => `child-${index + 1}`,
    );
    await seedParentPath({ tasks, insertResults: false });
    let call = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        call += 1;
        return textReply(`Automatic reply ${call}.`, `p${call}`);
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);

    const autoIds: string[] = [];
    for (let index = 1; index <= 10; index += 1) {
      await runAutomaticFromResult(`child-${index}`, `Task ${index} result.`);
      const reply = (await activeMessages()).at(-1);
      if (!reply) throw new Error("Expected an automatic reply");
      autoIds.push(reply.id);
    }
    expect(providerState.parentPrompts).toHaveLength(10);
    const beforeEleventh = await storedMessageRows();
    const beforeEleventhIds = (await activeMessages()).map(
      (message) => message.id,
    );
    expect(beforeEleventhIds).toEqual(["u-1", "a-1", ...autoIds]);
    expectParentChain(beforeEleventh, beforeEleventhIds);

    await insertResult("child-11", "Task 11 result.");
    expect(
      await startNextTurnFromInbox({
        agentSessionId: SESSION,
        workspaceId: WORKSPACE,
      }),
    ).toBe("none");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(providerState.parentPrompts).toHaveLength(10);
    expect(await storedMessageRows()).toEqual(beforeEleventh);
    expect(
      (await inboxRows()).find(
        (row) => row.task_agent_session_id === "child-11",
      ),
    ).toMatchObject({ state: "waiting", task_outcome: "succeeded" });
    expect((await getSession()).automaticRepliesPaused).toBe("limit");
  });

  it("leaves a-1 and the active leaf untouched when an automatic reply is stopped before output", async () => {
    await seedParentPath({ insertResults: false });
    const entered = Promise.withResolvers<void>();
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        entered.resolve();
        return Promise.resolve({
          stream: new ReadableStream<LanguageModelV3StreamPart>({
            start(controller) {
              const abort = () =>
                controller.error(
                  options.abortSignal?.reason ?? new Error("aborted"),
                );
              if (options.abortSignal?.aborted) abort();
              else
                options.abortSignal?.addEventListener("abort", abort, {
                  once: true,
                });
            },
          }),
        });
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    const a1Before = await storedMessageRow("a-1");
    await insertResult("child-1", "Task 1 result.");

    expect(
      await startNextTurnFromInbox({
        agentSessionId: SESSION,
        workspaceId: WORKSPACE,
      }),
    ).toBe("started");
    await entered.promise;
    const cancel = await app.request(`${BASE}/${SESSION}/cancel`, {
      method: "POST",
    });
    expect(cancel.status).toBe(200);
    await waitForStatus("cancelled");
    expect(await storedMessageRow("a-1")).toEqual(a1Before);
    expect(await activeLeafId()).toBe("a-1");
    expect((await storedMessageRows()).map((row) => row.id).sort()).toEqual([
      "a-1",
      "u-1",
    ]);
  });

  it("leaves a-1 and the active leaf untouched when an automatic reply fails before output", async () => {
    await seedParentPath({ insertResults: false });
    const parentModel = new MockLanguageModelV3({
      doStream: () =>
        Promise.resolve({
          stream: new ReadableStream<LanguageModelV3StreamPart>({
            start(controller) {
              controller.error(new Error("failed before output"));
            },
          }),
        }),
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    const a1Before = await storedMessageRow("a-1");
    await insertResult("child-1", "Task 1 result.");

    const outcome = await startNextTurnFromInbox({
      agentSessionId: SESSION,
      workspaceId: WORKSPACE,
    });
    expect(outcome).not.toBe("none");
    await waitForStatus("failed");
    expect(await storedMessageRow("a-1")).toEqual(a1Before);
    expect(await activeLeafId()).toBe("a-1");
    expect((await storedMessageRows()).map((row) => row.id).sort()).toEqual([
      "a-1",
      "u-1",
    ]);
  });

  it("reads a compacted Session in an automatic reply and the next User Turn", async () => {
    await seedParentPath();
    const summaryText = "Compacted summary 2600.";
    let calls = 0;
    const parentModel = new MockLanguageModelV3({
      doGenerate: () =>
        Promise.resolve({
          content: [{ type: "text" as const, text: summaryText }],
          finishReason: { unified: "stop" as const, raw: "stop" },
          usage: USAGE,
          warnings: [],
        }),
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        calls += 1;
        return textReply(`Reply ${calls}.`, `p${calls}`);
      },
    });
    providerState.models.set("parent-model", parentModel);

    const compact = await app.request(`${BASE}/${SESSION}/compact`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(compact.status).toBe(201);
    expect(await compact.json()).toMatchObject({ text: summaryText });

    expect(
      await startNextTurnFromInbox({
        agentSessionId: SESSION,
        workspaceId: WORKSPACE,
      }),
    ).toBe("started");
    await waitForStatus("succeeded");
    await vi.waitFor(async () => {
      expect((await inboxRows())[0]?.state).toBe("delivered");
    });
    const automaticPrompt = providerState.parentPrompts[0] ?? [];
    const automaticNonSystem = automaticPrompt.filter(
      (message) => message.role !== "system",
    );
    expect(automaticNonSystem[0]?.role).toBe("user");
    expect(textOfMessage(automaticNonSystem[0] ?? { content: "" })).toContain(
      summaryText,
    );
    expect(occurrences(automaticPrompt, summaryText)).toBe(1);
    expect(occurrences(automaticPrompt, "Task 1 result.")).toBe(1);
    expect(occurrences(automaticPrompt, RESULT_LINE)).toBe(1);
    expect(userTexts(automaticPrompt)).not.toContain("Start");
    expect(
      userTexts(automaticPrompt).some((text) => text.includes("Started it.")),
    ).toBe(false);
    expect(
      (await activeMessages()).some((message) =>
        message.id.endsWith("-summary"),
      ),
    ).toBe(false);

    const autoReply = (await activeMessages()).at(-1);
    if (!autoReply) throw new Error("Expected an automatic reply");
    const next = await startUserTurn("u-2", "Next question", autoReply.id);
    await waitForStatus("succeeded");
    await next.body?.cancel();
    expect(providerState.parentPrompts).toHaveLength(2);
    const nextPrompt = providerState.parentPrompts[1] ?? [];
    const nextNonSystem = nextPrompt.filter(
      (message) => message.role !== "system",
    );
    expect(nextNonSystem[0]?.role).toBe("user");
    expect(textOfMessage(nextNonSystem[0] ?? { content: "" })).toContain(
      summaryText,
    );
    expect(occurrences(nextPrompt, summaryText)).toBe(1);
    expect(occurrences(nextPrompt, "Task 1 result.")).toBe(1);
    expect(occurrences(nextPrompt, RESULT_LINE)).toBe(1);
    expect(userTexts(nextPrompt)).not.toContain("Start");
    expect(
      userTexts(nextPrompt).some((text) => text.includes("Started it.")),
    ).toBe(false);
    expect(userTexts(nextPrompt).at(-1)).toBe("Next question");
    expect(
      (await activeMessages()).some((message) =>
        message.id.endsWith("-summary"),
      ),
    ).toBe(false);
  });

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

  it("reports no pause while a Tool approval is what the Session waits for", async () => {
    await seedParentPath({ status: "cancelled" });
    await pg.query(
      `UPDATE "agent_session_message"
       SET "parts" = '[{"type":"tool-approvalHold","toolCallId":"tc-1",
          "state":"approval-requested","input":{},"approval":{"id":"ap-1"}}]'::jsonb
       WHERE "agent_session_id" = $1 AND "id" = 'a-1'`,
      [SESSION],
    );

    expect((await getSession()).automaticRepliesPaused).toBeNull();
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

  it.each([
    {
      name: "the Provider rejects the call",
      respond: () => Promise.reject(new Error("401 bad key")),
    },
    {
      name: "the stream reports an error",
      respond: () =>
        partsReply([{ type: "error", error: new Error("overloaded") }]),
    },
    { name: "the completion is empty", respond: () => partsReply([]) },
  ])(
    "ends as failed and does not loop when an automatic reply has no output because $name",
    async ({ respond }) => {
      await seedParentPath();
      let calls = 0;
      providerState.models.set(
        "parent-model",
        new MockLanguageModelV3({
          // why: bounded, so a regression fails the count instead of hanging the run
          doStream: () => (++calls > 5 ? textReply("Too late.") : respond()),
          doGenerate: () => Promise.reject(new Error("no generation")),
        }),
      );

      expect(
        await startNextTurnFromInbox({
          agentSessionId: SESSION,
          workspaceId: WORKSPACE,
        }),
      ).toBe("started");
      await waitForStatus("failed");
      await new Promise((resolve) => setTimeout(resolve, 200));

      expect(calls).toBe(1);
      expect(await sessionStatus()).toBe("failed");
      expect(await activeLeafId()).toBe("a-1");
      expect((await inboxRows()).map((row) => row.state)).toEqual(["waiting"]);
      expect(
        await startNextTurnFromInbox({
          agentSessionId: SESSION,
          workspaceId: WORKSPACE,
        }),
      ).toBe("none");
    },
  );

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

  it("starts an automatic Turn when switching back to a branch with a waiting result", async () => {
    await seedParentPath();
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        providerState.parentPrompts.push(options.prompt);
        return textReply("Back on the branch.", "p1");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    await pg.query(
      `INSERT INTO "agent_session_message"
         ("agent_session_id", "id", "parent_id", "role", "parts")
       VALUES ($1, 'a-edit', 'u-1', 'assistant',
               '[{"type":"text","text":"Other branch."}]'::jsonb)`,
      [SESSION],
    );
    await pg.query(
      `UPDATE "agent_session" SET "active_leaf_id" = 'a-edit' WHERE "id" = $1`,
      [SESSION],
    );

    const response = await app.request(`${BASE}/${SESSION}/active-leaf`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId: "a-1" }),
    });

    expect(response.status).toBe(200);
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

  it("starts nothing when switching to a branch with no waiting result", async () => {
    await seedParentPath();
    let calls = 0;
    const parentModel = new MockLanguageModelV3({
      doStream: () => {
        calls += 1;
        return textReply("Should not run.", "p1");
      },
      doGenerate: () => Promise.reject(new Error("no generation")),
    });
    providerState.models.set("parent-model", parentModel);
    await pg.query(
      `INSERT INTO "agent_session_message"
         ("agent_session_id", "id", "parent_id", "role", "parts")
       VALUES ($1, 'a-edit', 'u-1', 'assistant',
               '[{"type":"text","text":"Other branch."}]'::jsonb)`,
      [SESSION],
    );

    const response = await app.request(`${BASE}/${SESSION}/active-leaf`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId: "a-edit" }),
    });

    expect(response.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls).toBe(0);
    expect(providerState.parentPrompts).toHaveLength(0);
    expect((await inboxRows())[0]?.state).toBe("waiting");
    expect(await activeLeafId()).toBe("a-edit");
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
