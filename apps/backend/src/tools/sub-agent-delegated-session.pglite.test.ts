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
import type { LanguageModelV3StreamPart } from "@ai-sdk/provider";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";
import { APICallError } from "ai";
import { DEFAULT_AGENT_MAX_STEPS } from "@platypus/schemas";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { TEST_USAGE_MODEL } from "../runs/run-plan.test-fixtures.ts";
import { startRun } from "../runs/run-lifecycle.ts";
import { runRegistry } from "../runs/run-registry.ts";
import { driveOnce } from "../runs/drive.ts";
import { AgentSessionSink } from "../runs/sinks/agent-session-sink.ts";
import {
  openSubAgentToolSession,
  openToolSession,
  type ToolSessionQueries,
  type ToolSessionScope,
} from "./tool-session.ts";
import { composeToolSet, registerToolSet } from "./index.ts";
import { CORE_BUILTIN_OWNER } from "../plugins/registry.ts";
import { makePluginContext } from "../test-utils.ts";
import { archiveAgent } from "../services/agent.ts";
import { detachResource } from "../services/attachment.ts";
import { listArtifacts } from "../services/artifact.ts";
import { createArtifactTools } from "./artifacts.ts";
import { createNotificationTools } from "./notification.ts";
import { withRunSource } from "../event-causation.ts";
import {
  createDelegateTool,
  createDelegateTools,
  createSubAgentDelegate,
  SUB_AGENT_STOPPED_NOTE,
  type LoadedSubAgentTools,
} from "./sub-agent.ts";
import { DELEGATE_TOOL_NAME } from "./turn-tool-names.ts";
import { orgScope, workspaceScope, type WorkspaceScope } from "../scope.ts";
import type { ParentRunContext, ResolvedRunPlan } from "../runs/types.ts";
import type { PlatypusUIMessage } from "../types.ts";
import { getStorage } from "../storage/index.ts";
import { canonicalStorageKeyFromUrl } from "../storage/file-reference.ts";
import { agentSessionStorageKeyPrefix } from "../storage/keys.ts";
import { useTempDiskStorage } from "../storage/temp-disk.test-fixtures.ts";

const { holder } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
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

const step = (
  parts: LanguageModelV3StreamPart[],
  unified: "stop" | "tool-calls" | "length" = "stop",
): LanguageModelV3StreamPart[] => [
  { type: "stream-start", warnings: [] },
  ...parts,
  { type: "finish", finishReason: { unified, raw: unified }, usage: USAGE },
];

const text = (id: string, delta: string): LanguageModelV3StreamPart[] => [
  { type: "text-start", id },
  { type: "text-delta", id, delta },
  { type: "text-end", id },
];

const toolCall = (
  id: string,
  toolName: string,
  input = "{}",
): LanguageModelV3StreamPart[] => [
  { type: "tool-input-start", id, toolName },
  { type: "tool-input-end", id },
  { type: "tool-call", toolCallId: id, toolName, input },
];

const modelOf = (...steps: LanguageModelV3StreamPart[][]) => {
  let index = 0;
  return new MockLanguageModelV3({
    doStream: () => {
      const chunks = steps[Math.min(index, steps.length - 1)];
      index += 1;
      return Promise.resolve({
        stream: simulateReadableStream({ chunks }),
      });
    },
  });
};

const toolThenAnswerModel = () =>
  new MockLanguageModelV3({
    doStream: (options) => {
      const answered = JSON.stringify(options.prompt).includes('"role":"tool"');
      return Promise.resolve({
        stream: simulateReadableStream({
          chunks: answered
            ? step(text("t1", "Done."))
            : step(toolCall("tc1", "work"), "tool-calls"),
        }),
      });
    },
  });

const failingModel = (message = "Model exploded") =>
  new MockLanguageModelV3({
    doStream: () => Promise.reject(new Error(message)),
  });

const GATE_SCOPE = {
  orgId: "org-1",
  workspaceId: "ws-1",
  attended: false,
  toolSetIds: new Map<string, string>(),
  readOnlyHints: new Map<string, "read-only" | "writes">(),
};

const LIFETIME_TOOLSET_ID = "test.delegated-task-lifetime-2592";
const workHandler = vi.hoisted(() => ({
  current: undefined as ((signal?: AbortSignal) => Promise<string>) | undefined,
}));

registerToolSet(
  LIFETIME_TOOLSET_ID,
  composeToolSet({
    id: LIFETIME_TOOLSET_ID,
    pluginName: CORE_BUILTIN_OWNER,
    isCore: true,
    plugin: makePluginContext(),
    contribution: {
      name: "Delegated task lifetime test",
      category: "Test",
      description: "A blocking Tool for delegated task lifetime tests",
      tools: {
        work: {
          inputSchema: z.object({}),
          execute: () => workHandler.current?.() ?? Promise.resolve("worked"),
        },
      },
    },
  }),
);

const parentScope: WorkspaceScope = workspaceScope(
  orgScope({ principal: { kind: "user", userId: "u1", name: "Ada" } }, "org-1"),
  "ws-1",
  true,
);

const emptySkills = () =>
  Promise.resolve({ skills: [], permittedSkillIds: [] as string[] });

const loadedTools = (
  tools: LoadedSubAgentTools["tools"] = {},
): LoadedSubAgentTools => ({
  tools,
  readOnlyToolNames: new Set(),
  gateScope: GATE_SCOPE,
});

type DelegateOptions = Parameters<typeof createSubAgentDelegate>[0];

const delegateOptions = (
  parentRun: ParentRunContext,
  over: Partial<DelegateOptions> = {},
): DelegateOptions => ({
  id: "child-agent",
  name: "Child",
  instructions: "Do the work.",
  loadTools: () => Promise.resolve(loadedTools()),
  loadSkills: emptySkills,
  hasSandboxToolSet: false,
  promptContext: {
    orgId: "org-1",
    workspace: { id: "ws-1" },
    user: { id: "u1", name: "Ada" },
  },
  plan: {
    model: modelOf(step(text("t1", "Done."))),
    usageModel: TEST_USAGE_MODEL,
    maxSteps: DEFAULT_AGENT_MAX_STEPS,
  },
  parentRun,
  ...over,
});

const parentRunOf = (
  runId = "parent-1",
  over: Partial<ParentRunContext> = {},
): ParentRunContext => ({
  runId,
  scope: parentScope,
  setDelegateUsage: () => undefined,
  setDelegatedSession: () => undefined,
  ...over,
});

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Ada', 'ada@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p-1', 'org-1', 'Primary', 'OpenAI', 'k1', '[]', 'model-x');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-1' || '-' || 'ws-1', 'ws-1', 'provider', 'p-1');
    INSERT INTO "agent"
      ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id")
      VALUES ('parent-agent', 'ws-1', NULL, 'p-1', 'Parent', 'Coordinates', 'model-x'),
             ('child-agent', 'ws-1', NULL, 'p-1', 'Child', 'Works', 'model-x'),
             ('child-agent-2', 'ws-1', NULL, 'p-1', 'Other Child', 'Also works', 'model-x'),
             ('twin-agent', 'ws-1', NULL, 'p-1', 'Child', 'Duplicate name', 'model-x'),
             ('shared-child', NULL, 'org-1', 'p-1', 'Shared Child', 'Shared works', 'model-x');
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  await pg.exec(`
    DELETE FROM "artifact";
    DELETE FROM "notification";
    DELETE FROM "agent_session";
    DELETE FROM "attachment" WHERE "resource_id" = 'shared-child';
    UPDATE "agent" SET "archived_at" = NULL;
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "status")
      VALUES ('parent-1', 'ws-1', 'parent-agent', 'running');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-shared-child', 'ws-1', 'agent', 'shared-child');
  `);
});

type SessionRow = {
  id: string;
  agentId: string;
  status: string;
  parentAgentSessionId: string | null;
  memorySnapshot: string | null;
  activeLeafId: string | null;
};

type MessageRow = {
  id: string;
  parentId: string | null;
  role: string;
  parts: PlatypusUIMessage["parts"];
  metadata: Record<string, unknown> | null;
};

const sessions = async (): Promise<SessionRow[]> =>
  (
    await pg.query<{
      id: string;
      agent_id: string;
      status: string;
      parent_agent_session_id: string | null;
      memory_snapshot: string | null;
      active_leaf_id: string | null;
    }>(
      `SELECT "id", "agent_id", "status", "parent_agent_session_id",
              "memory_snapshot", "active_leaf_id"
       FROM "agent_session"
       WHERE "parent_agent_session_id" IS NOT NULL
       ORDER BY "created_at", "id"`,
    )
  ).rows.map((row) => ({
    id: row.id,
    agentId: row.agent_id,
    status: row.status,
    parentAgentSessionId: row.parent_agent_session_id,
    memorySnapshot: row.memory_snapshot,
    activeLeafId: row.active_leaf_id,
  }));

const messages = async (agentSessionId: string): Promise<MessageRow[]> =>
  (
    await pg.query<{
      id: string;
      parent_id: string | null;
      role: string;
      parts: PlatypusUIMessage["parts"];
      metadata: Record<string, unknown> | null;
    }>(
      `SELECT "id", "parent_id", "role", "parts", "metadata"
       FROM "agent_session_message"
       WHERE "agent_session_id" = $1
       ORDER BY "created_at", "id"`,
      [agentSessionId],
    )
  ).rows.map((row) => ({
    id: row.id,
    parentId: row.parent_id,
    role: row.role,
    parts: row.parts,
    metadata: row.metadata,
  }));

const textOf = (row: MessageRow | undefined): string =>
  (row?.parts ?? [])
    .filter(
      (part): part is Extract<typeof part, { type: "text" }> =>
        part.type === "text",
    )
    .map((part) => part.text)
    .join("");

const drain = async <T>(
  gen: AsyncGenerator<T>,
): Promise<{
  yielded: T[];
  error?: unknown;
}> => {
  const yielded: T[] = [];
  try {
    for await (const value of gen) yielded.push(value);
    return { yielded };
  } catch (error) {
    return { yielded, error };
  }
};

useTempDiskStorage();

describe("a delegated task's Session", () => {
  it("exists as running while the task works, with the task and the reply so far, then succeeds with the rest", async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const task = "Audit the board";
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRunOf(), {
        plan: {
          model: modelOf(
            step(
              [
                ...text("t1", "Working through it."),
                ...toolCall("tc1", "work"),
              ],
              "tool-calls",
            ),
            step(text("t2", "All done.")),
          ),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
        loadTools: () =>
          Promise.resolve(
            loadedTools({
              work: {
                inputSchema: z.object({}),
                execute: async () => {
                  entered.resolve();
                  await release.promise;
                  return "worked";
                },
              },
            }),
          ),
      }),
    );

    const running = drain(delegate.run(task, { toolCallId: "call-1" }));
    await entered.promise;

    await vi.waitFor(
      async () => {
        const [child] = await sessions();
        expect(child).toBeDefined();
        const rows = await messages(child.id);
        const reply = rows.find((row) => row.role === "assistant");
        expect(textOf(reply)).toContain("Working through it.");
      },
      { timeout: 6_500 },
    );

    const [runningSession] = await sessions();
    expect(runningSession).toMatchObject({
      agentId: "child-agent",
      status: "running",
      parentAgentSessionId: "parent-1",
      memorySnapshot: null,
    });
    const runningMessages = await messages(runningSession.id);
    const taskRow = runningMessages.find((row) => row.role === "user");
    expect(taskRow).toMatchObject({
      parentId: null,
      parts: [{ type: "text", text: task }],
    });
    expect(runningMessages).toHaveLength(2);
    const partial = runningMessages.find((row) => row.role === "assistant");
    expect(partial?.parentId).toBe(taskRow?.id);
    expect(textOf(partial)).toContain("Working through it.");
    expect(partial?.metadata).toMatchObject({ agentId: "child-agent" });

    release.resolve();
    const result = await running;
    expect(result.error).toBeUndefined();
    expect(result.yielded.at(-1)?.text).toBe("All done.");

    const doneSession = (await sessions())[0];
    expect(doneSession.status).toBe("succeeded");
    const doneMessages = await messages(doneSession.id);
    expect(doneMessages).toHaveLength(2);
    const reply = doneMessages.find((row) => row.role === "assistant");
    expect(textOf(reply)).toContain("Working through it.");
    expect(textOf(reply)).toContain("All done.");
    expect(reply?.metadata).toMatchObject({
      agentId: "child-agent",
      tokenUsage: { inputTokens: 20, outputTokens: 8 },
    });
    expect(
      (reply?.metadata as { toolDurations?: Record<string, number> })
        .toolDurations?.tc1,
    ).toEqual(expect.any(Number));
    const toolPart = reply?.parts.find(
      (part) => (part as { type: string }).type === "tool-work",
    ) as { toolMetadata?: { durationMs?: number } } | undefined;
    expect(toolPart?.toolMetadata?.durationMs).toEqual(expect.any(Number));
    expect(doneSession.activeLeafId).toBe(reply?.id);
    expect(doneSession.memorySnapshot).toBeNull();
    const summaries = await pg.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM "agent_session_summary"
       WHERE "agent_session_id" = $1`,
      [doneSession.id],
    );
    expect(summaries.rows[0]?.count).toBe(0);
  });

  it("ends succeeded when cut short by the output ceiling, keeping the partial reply", async () => {
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRunOf(), {
        plan: {
          model: modelOf(step(text("t1", "Partial answer"), "length")),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
      }),
    );

    const result = await drain(delegate.run("Tight ceiling", {}));
    expect(result.error).toBeUndefined();
    const [child] = await sessions();
    expect(child.status).toBe("succeeded");
    const reply = (await messages(child.id)).find(
      (row) => row.role === "assistant",
    );
    expect(textOf(reply)).toContain("Partial answer");
    expect(reply?.metadata).toMatchObject({ truncatedByTokenLimit: true });
  });

  it("ends succeeded when cut short by the step ceiling, keeping its text", async () => {
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRunOf(), {
        plan: {
          model: modelOf(
            step(
              [
                ...text("t1", "Started but incomplete"),
                ...toolCall("tc1", "work"),
              ],
              "tool-calls",
            ),
          ),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: 1,
        },
        loadTools: () =>
          Promise.resolve(
            loadedTools({
              work: {
                inputSchema: z.object({}),
                execute: () => Promise.resolve("worked"),
              },
            }),
          ),
      }),
    );

    const result = await drain(delegate.run("Step ceiling", {}));
    expect(result.error).toBeUndefined();
    const [child] = await sessions();
    expect(child.status).toBe("succeeded");
    const reply = (await messages(child.id)).find(
      (row) => row.role === "assistant",
    );
    expect(textOf(reply)).toContain("Started but incomplete");
    expect(reply?.metadata).toMatchObject({ stoppedAtStepLimit: true });
  });

  it("ends failed on a model error, keeping the task", async () => {
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRunOf(), {
        plan: {
          model: failingModel(),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
      }),
    );

    const result = await drain(delegate.run("Model fails", {}));
    expect(result.error).toBeInstanceOf(Error);
    const [child] = await sessions();
    expect(child.status).toBe("failed");
    const rows = await messages(child.id);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      role: "user",
      parts: [{ type: "text", text: "Model fails" }],
    });
    expect(rows[1]).toMatchObject({ role: "assistant", parts: [] });
  });

  it("keeps the Session with its task and ends failed when loading Tools fails", async () => {
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRunOf(), {
        loadTools: () => Promise.reject(new Error("Tools unavailable")),
      }),
    );

    const result = await drain(delegate.run("No tools", {}));
    expect(result.error).toBeInstanceOf(Error);
    const [child] = await sessions();
    expect(child.status).toBe("failed");
    const rows = await messages(child.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.parts).toEqual([{ type: "text", text: "No tools" }]);
  });

  it("ends failed on a timeout, keeping its task and any partial reply", async () => {
    const delegate = createSubAgentDelegate(
      delegateOptions(
        parentRunOf("parent-1", {
          timeouts: { perStepTimeoutMs: 10_000, perRunTimeoutMs: 500 },
        }),
        {
          plan: {
            model: modelOf(
              step(
                [
                  ...text("t1", "Before the timeout"),
                  ...toolCall("tc1", "work"),
                ],
                "tool-calls",
              ),
            ),
            usageModel: TEST_USAGE_MODEL,
            maxSteps: DEFAULT_AGENT_MAX_STEPS,
          },
          loadTools: () =>
            Promise.resolve(
              loadedTools({
                work: {
                  inputSchema: z.object({}),
                  execute: (_args, options) =>
                    new Promise((_resolve, reject) => {
                      options.abortSignal?.addEventListener(
                        "abort",
                        () => reject(new Error("aborted")),
                        { once: true },
                      );
                    }),
                },
              }),
            ),
        },
      ),
    );

    const result = await drain(delegate.run("Takes too long", {}));
    expect(result.error).toBeInstanceOf(Error);
    const [child] = await sessions();
    expect(child.status).toBe("failed");
    const rows = await messages(child.id);
    expect(rows.find((row) => row.role === "user")?.parts).toEqual([
      { type: "text", text: "Takes too long" },
    ]);
    expect(textOf(rows.find((row) => row.role === "assistant"))).toContain(
      "Before the timeout",
    );
  });

  it("keeps the Fallback model's partial reply when it replaces a failed first attempt and then times out", async () => {
    const primary = new MockLanguageModelV3({
      doStream: () =>
        Promise.resolve({
          stream: simulateReadableStream({
            chunks: [
              { type: "stream-start", warnings: [] },
              ...text("t1", "Primary partial"),
              {
                type: "error",
                error: new APICallError({
                  message: "provider failed",
                  url: "https://provider.example/v1/chat",
                  requestBodyValues: {},
                  statusCode: 503,
                  isRetryable: true,
                }),
              },
            ],
          }),
        }),
    });
    const fallbackModel = modelOf(
      step(
        [...text("t1", "Fallback partial"), ...toolCall("tc1", "work")],
        "tool-calls",
      ),
    );
    const delegate = createSubAgentDelegate(
      delegateOptions(
        parentRunOf("parent-1", {
          timeouts: { perStepTimeoutMs: 10_000, perRunTimeoutMs: 500 },
        }),
        {
          plan: {
            model: primary,
            usageModel: TEST_USAGE_MODEL,
            maxSteps: DEFAULT_AGENT_MAX_STEPS,
          },
          fallback: {
            plan: {
              model: fallbackModel,
              usageModel: TEST_USAGE_MODEL,
              maxSteps: DEFAULT_AGENT_MAX_STEPS,
            },
            guardrails: null,
          } as unknown as DelegateOptions["fallback"],
          loadTools: () =>
            Promise.resolve(
              loadedTools({
                work: {
                  inputSchema: z.object({}),
                  execute: (_args, options) =>
                    new Promise((_resolve, reject) => {
                      options.abortSignal?.addEventListener(
                        "abort",
                        () => reject(new Error("aborted")),
                        { once: true },
                      );
                    }),
                },
              }),
            ),
        },
      ),
    );

    const result = await drain(delegate.run("Fallback after timeout", {}));
    expect(result.error).toBeInstanceOf(Error);
    const [child] = await sessions();
    expect(child.status).toBe("failed");
    const reply = (await messages(child.id)).find(
      (row) => row.role === "assistant",
    );
    expect(textOf(reply)).toContain("Fallback partial");
  });

  it("ends cancelled with its parent, keeping its text", async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const parent = startRun({
      runId: "parent-1",
      onTerminate: () => undefined,
    });
    const parentRun = parentRunOf("parent-1", {
      setDelegateUsage: parent.setDelegateUsage,
      setDelegatedSession: parent.setDelegatedSession,
    });
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRun, {
        plan: {
          model: modelOf(
            step(
              [...text("t1", "Was working"), ...toolCall("tc1", "work")],
              "tool-calls",
            ),
          ),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
        loadTools: () =>
          Promise.resolve(
            loadedTools({
              work: {
                inputSchema: z.object({}),
                execute: async () => {
                  entered.resolve();
                  await release.promise;
                  return "worked";
                },
              },
            }),
          ),
      }),
    );

    const running = drain(
      delegate.run("Stopped with parent", {
        abortSignal: parent.handle.signal,
      }),
    );
    await entered.promise;
    expect(runRegistry.cancel("parent-1")).toBe(true);
    const result = await running;
    expect(result.error).toBeInstanceOf(Error);

    const [child] = await sessions();
    expect(child.status).toBe("cancelled");
    const rows = await messages(child.id);
    expect(rows.find((row) => row.role === "user")?.parts).toEqual([
      { type: "text", text: "Stopped with parent" },
    ]);
    expect(textOf(rows.find((row) => row.role === "assistant"))).toContain(
      "Was working",
    );
    release.resolve();
    await parent.finish("cancelled");
  });

  it("ends cancelled when stopped on its own, keeping its task and text", async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRunOf(), {
        plan: {
          model: modelOf(
            step(
              [...text("t1", "Own work"), ...toolCall("tc1", "work")],
              "tool-calls",
            ),
          ),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
        loadTools: () =>
          Promise.resolve(
            loadedTools({
              work: {
                inputSchema: z.object({}),
                execute: (_args, options) => {
                  entered.resolve();
                  return new Promise((resolve, reject) => {
                    options.abortSignal?.addEventListener(
                      "abort",
                      () => reject(new Error("aborted")),
                      { once: true },
                    );
                    void release.promise.then(() => resolve("worked"));
                  });
                },
              },
            }),
          ),
      }),
    );

    const running = drain(delegate.run("Stopped on its own", {}));
    await entered.promise;
    const [child] = await sessions();
    expect(child.status).toBe("running");
    expect(runRegistry.cancel(child.id)).toBe(true);
    const result = await running;
    expect(result.error).toBeUndefined();
    expect(result.yielded.at(-1)).toEqual({
      entries: [],
      text: "Own work",
      stoppedByUser: true,
    });
    expect(child.status).toBe("running");
    const [stopped] = await sessions();
    expect(stopped.status).toBe("cancelled");
    const rows = await messages(child.id);
    expect(rows.find((row) => row.role === "user")?.parts).toEqual([
      { type: "text", text: "Stopped on its own" },
    ]);
    expect(textOf(rows.find((row) => row.role === "assistant"))).toContain(
      "Own work",
    );
    release.resolve();
  });

  it("ends cancelled with no text when stopped before it wrote anything", async () => {
    const entered = Promise.withResolvers<void>();
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRunOf(), {
        plan: {
          model: modelOf(step(toolCall("tc1", "work"), "tool-calls")),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
        loadTools: () =>
          Promise.resolve(
            loadedTools({
              work: {
                inputSchema: z.object({}),
                execute: (_args, options) => {
                  entered.resolve();
                  return new Promise((_resolve, reject) => {
                    options.abortSignal?.addEventListener(
                      "abort",
                      () => reject(new Error("aborted")),
                      { once: true },
                    );
                  });
                },
              },
            }),
          ),
      }),
    );

    const running = drain(delegate.run("No text yet", {}));
    await entered.promise;
    const [child] = await sessions();
    expect(runRegistry.cancel(child.id)).toBe(true);
    const result = await running;
    expect(result.error).toBeUndefined();
    expect(result.yielded.at(-1)).toEqual({
      entries: [],
      stoppedByUser: true,
    });
    const [stopped] = await sessions();
    expect(stopped.status).toBe("cancelled");
    const rows = await messages(child.id);
    expect(rows.find((row) => row.role === "user")?.parts).toEqual([
      { type: "text", text: "No text yet" },
    ]);
    expect(textOf(rows.find((row) => row.role === "assistant"))).toBe("");
  });

  it("stops one of two running tasks, leaving the other and its parent running", async () => {
    const quickEntered = Promise.withResolvers<void>();
    const quickRelease = Promise.withResolvers<void>();
    const slowEntered = Promise.withResolvers<void>();
    const parent = startRun({
      runId: "parent-1",
      onTerminate: () => undefined,
    });
    const delegated = new Map<string, string>();
    const parentRun = parentRunOf("parent-1", {
      setDelegateUsage: parent.setDelegateUsage,
      setDelegatedSession: (toolCallId, sessionId) => {
        delegated.set(toolCallId, sessionId);
        parent.setDelegatedSession(toolCallId, sessionId);
      },
    });
    const quick = createSubAgentDelegate(
      delegateOptions(parentRun, {
        id: "child-agent",
        name: "Quick",
        plan: {
          model: modelOf(
            step(
              [...text("q1", "Quick working."), ...toolCall("qwork", "work")],
              "tool-calls",
            ),
            step(text("q2", "Quick done.")),
          ),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
        loadTools: () =>
          Promise.resolve(
            loadedTools({
              work: {
                inputSchema: z.object({}),
                execute: async () => {
                  quickEntered.resolve();
                  await quickRelease.promise;
                  return "worked";
                },
              },
            }),
          ),
      }),
    );
    const slow = createSubAgentDelegate(
      delegateOptions(parentRun, {
        id: "child-agent-2",
        name: "Slow",
        plan: {
          model: modelOf(step(toolCall("tc1", "work"), "tool-calls")),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
        loadTools: () =>
          Promise.resolve(
            loadedTools({
              work: {
                inputSchema: z.object({}),
                execute: (_args, options) => {
                  slowEntered.resolve();
                  return new Promise((_resolve, reject) => {
                    options.abortSignal?.addEventListener(
                      "abort",
                      () => reject(new Error("aborted")),
                      { once: true },
                    );
                  });
                },
              },
            }),
          ),
      }),
    );
    const tool = createDelegateTool([quick, slow]);
    const prompts: unknown[] = [];
    const parentModel = new MockLanguageModelV3({
      doStream: (options) => {
        prompts.push(options.prompt);
        return Promise.resolve({
          stream: simulateReadableStream({
            chunks:
              prompts.length === 1
                ? step(
                    [
                      ...toolCall(
                        "d0",
                        DELEGATE_TOOL_NAME,
                        JSON.stringify({
                          subAgent: "Quick",
                          task: "Be quick",
                        }),
                      ),
                      ...toolCall(
                        "d1",
                        DELEGATE_TOOL_NAME,
                        JSON.stringify({
                          subAgent: "Slow",
                          task: "Take a while",
                        }),
                      ),
                    ],
                    "tool-calls",
                  )
                : step(text("p1", "Parent done.")),
          }),
        });
      },
    });
    const drive = driveOnce({
      plan: {
        model: parentModel,
        tools: { [DELEGATE_TOOL_NAME]: tool },
        usageModel: TEST_USAGE_MODEL,
        maxSteps: 3,
      },
      run: parent,
      prompt: "Fan out",
    });
    await Promise.all([quickEntered.promise, slowEntered.promise]);
    const quickSessionId = delegated.get("d0");
    const slowSessionId = delegated.get("d1");
    expect(quickSessionId).toBeDefined();
    expect(slowSessionId).toBeDefined();
    const running = await sessions();
    expect(running.find((row) => row.id === quickSessionId)?.status).toBe(
      "running",
    );
    expect(running.find((row) => row.id === slowSessionId)?.status).toBe(
      "running",
    );

    expect(runRegistry.cancel(slowSessionId!)).toBe(true);
    await vi.waitFor(
      async () => {
        const rows = await sessions();
        expect(rows.find((row) => row.id === slowSessionId)?.status).toBe(
          "cancelled",
        );
        expect(rows.find((row) => row.id === quickSessionId)?.status).toBe(
          "running",
        );
      },
      { timeout: 6_500 },
    );
    expect(parent.handle.signal.aborted).toBe(false);

    quickRelease.resolve();
    const result = await drive;
    expect(result.text).toBe("Parent done.");
    expect(parent.handle.signal.aborted).toBe(false);
    const rows = await sessions();
    expect(rows.find((row) => row.id === slowSessionId)?.status).toBe(
      "cancelled",
    );
    expect(rows.find((row) => row.id === quickSessionId)?.status).toBe(
      "succeeded",
    );
    expect(JSON.stringify(prompts[1])).toContain(SUB_AGENT_STOPPED_NOTE);
  });

  it("ends cancelled when the parent abandons its Tool call, keeping its text", async () => {
    const release = Promise.withResolvers<void>();
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRunOf(), {
        plan: {
          model: modelOf(
            step(
              [...text("t1", "Left part-way"), ...toolCall("tc1", "work")],
              "tool-calls",
            ),
          ),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
        loadTools: () =>
          Promise.resolve(
            loadedTools({
              work: {
                inputSchema: z.object({}),
                execute: async () => {
                  await release.promise;
                  return "worked";
                },
              },
            }),
          ),
      }),
    );

    const gen = delegate.run("Abandoned", {});
    for (;;) {
      const next = await gen.next();
      expect(next.done).toBe(false);
      if (next.done) break;
      if (
        next.value.entries.some(
          (entry) =>
            entry.type === "generating" &&
            entry.status === "completed" &&
            entry.text?.includes("Left part-way"),
        )
      ) {
        break;
      }
    }
    await gen.return(undefined);

    const [child] = await sessions();
    expect(child.status).toBe("cancelled");
    const rows = await messages(child.id);
    expect(rows.find((row) => row.role === "user")?.parts).toEqual([
      { type: "text", text: "Abandoned" },
    ]);
    expect(textOf(rows.find((row) => row.role === "assistant"))).toContain(
      "Left part-way",
    );
    release.resolve();
  });

  it("is left behind by an archived Agent only when onStart succeeds, and none when archived before it", async () => {
    await pg.query(
      `UPDATE "agent" SET "archived_at" = now() WHERE "id" = 'child-agent'`,
    );
    const delegate = createSubAgentDelegate(delegateOptions(parentRunOf()));

    const result = await drain(delegate.run("Too late", {}));
    expect(result.error).toBeInstanceOf(Error);
    expect(await sessions()).toEqual([]);
  });

  it("does not leave a Session for an unknown name or a colliding name", async () => {
    const tool = createDelegateTool([
      createSubAgentDelegate(delegateOptions(parentRunOf())),
    ]);
    const execute = tool.execute as unknown as (
      args: unknown,
      options: unknown,
    ) => AsyncGenerator<unknown>;
    const unknown = await drain(execute({ subAgent: "Nobody", task: "x" }, {}));
    expect(unknown.error).toBeInstanceOf(Error);

    const collisions = await createDelegateTools(
      [
        { id: "child-agent", name: "Twin", toolSetIds: [] },
        { id: "twin-agent", name: "twin ", toolSetIds: [] },
      ],
      () =>
        Promise.resolve({
          plan: delegateOptions(parentRunOf()).plan,
          guardrails: null,
        }),
      () => Promise.resolve(loadedTools()),
      delegateOptions(parentRunOf()).promptContext,
      emptySkills,
    );
    expect(collisions.tools).toEqual({});
    expect(collisions.failures).toHaveLength(2);
    expect(await sessions()).toEqual([]);
  });

  it("gives two parallel tasks for the same Agent separate Sessions, messages and Tools", async () => {
    const loadedSessions: string[] = [];
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRunOf(), {
        plan: {
          model: toolThenAnswerModel(),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
        loadTools: (sessionId) => {
          loadedSessions.push(sessionId);
          return Promise.resolve(
            loadedTools({
              work: {
                inputSchema: z.object({}),
                execute: () => Promise.resolve(sessionId),
              },
            }),
          );
        },
      }),
    );

    const [first, second] = await Promise.all([
      drain(delegate.run("Task one", {})),
      drain(delegate.run("Task two", {})),
    ]);
    expect(first.error).toBeUndefined();
    expect(second.error).toBeUndefined();
    expect(loadedSessions).toHaveLength(2);
    expect(new Set(loadedSessions).size).toBe(2);

    const rows = await sessions();
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.id))).toEqual(new Set(loadedSessions));
    for (const row of rows) {
      expect(row.status).toBe("succeeded");
      const stored = await messages(row.id);
      expect(stored).toHaveLength(2);
      const task = stored.find((message) => message.role === "user");
      expect(textOf(task)).toMatch(/^Task (one|two)$/);
      expect(
        textOf(stored.find((message) => message.role === "assistant")),
      ).toBe("Done.");
    }
  });

  it("stores an image in a delegated reply under its Session, and it stays readable from that Session", async () => {
    const runId = "delegated-image-1";
    const taskMessage: PlatypusUIMessage = {
      id: "task-image",
      role: "user",
      parts: [{ type: "text", text: "Draw a picture" }],
    };
    const sink = new AgentSessionSink({
      orgId: "org-1",
      workspaceId: "ws-1",
      ownerId: "u1",
      message: taskMessage,
      parentId: null,
      newAgentSession: {
        agentId: "child-agent",
        parentAgentSessionId: "parent-1",
      },
    });
    await sink.onStart({ runId, messages: [taskMessage] });
    await sink.onResolved({
      runId,
      plan: {
        resolved: { agentId: "child-agent", providerId: "p-1", modelId: "m" },
        resolvedModelId: "m" as ResolvedRunPlan["resolvedModelId"],
      },
    });
    const reply: PlatypusUIMessage = {
      id: "reply-image",
      role: "assistant",
      parts: [
        {
          type: "file",
          mediaType: "image/png",
          filename: "chart.png",
          url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
        },
      ],
    };
    await sink.onFinish({
      runId,
      status: "succeeded",
      messages: [taskMessage, reply],
      stats: {},
    });

    const replyRow = (await messages(runId)).find(
      (message) => message.role === "assistant",
    );
    const file = replyRow?.parts.find((part) => part.type === "file");
    expect(file).toBeDefined();
    const key = canonicalStorageKeyFromUrl((file as { url: string }).url);
    expect(key).toBeDefined();
    expect(key).toContain(
      agentSessionStorageKeyPrefix({
        orgId: "org-1",
        workspaceId: "ws-1",
        agentSessionId: runId,
      }),
    );
    const stored = await getStorage().getStream(key!);
    expect(stored).not.toBeNull();
    stored?.stream.destroy();
  });

  it("stores an Artifact a delegated task creates against its Session, attributed to the delegated Agent and listed for the parent", async () => {
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRunOf(), {
        plan: {
          model: modelOf(
            step(
              toolCall(
                "tc1",
                "createArtifact",
                JSON.stringify({
                  title: "Delegated notes",
                  type: "markdown",
                  content: "From the child",
                }),
              ),
              "tool-calls",
            ),
            step(text("t1", "Done.")),
          ),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
        loadTools: (sessionId) =>
          Promise.resolve(
            loadedTools(createArtifactTools("ws-1", sessionId, "child-agent")),
          ),
      }),
    );

    const result = await drain(delegate.run("Make notes", {}));
    expect(result.error).toBeUndefined();
    const [child] = await sessions();
    const artifactRows = await pg.query<{
      source_agent_session_id: string | null;
      created_by_agent_id: string | null;
    }>(
      `SELECT "source_agent_session_id", "created_by_agent_id" FROM "artifact"`,
    );
    expect(artifactRows.rows).toEqual([
      {
        source_agent_session_id: child.id,
        created_by_agent_id: "child-agent",
      },
    ]);
    const listed = await listArtifacts(
      holder.db as unknown as Parameters<typeof listArtifacts>[0],
      { workspaceId: "ws-1" },
      { limit: 20, offset: 0, sourceAgentSessionId: "parent-1" },
    );
    expect(listed.results.map((artifact) => artifact.title)).toEqual([
      "Delegated notes",
    ]);
  });

  it("lets the User's own Session with the delegated Agent reply while the Agent works on a delegated task, without either changing the other", async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRunOf(), {
        plan: {
          model: modelOf(
            step(
              [...text("t1", "Delegated work"), ...toolCall("tc1", "work")],
              "tool-calls",
            ),
            step(text("t2", "Delegated done.")),
          ),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
        loadTools: () =>
          Promise.resolve(
            loadedTools({
              work: {
                inputSchema: z.object({}),
                execute: async () => {
                  entered.resolve();
                  await release.promise;
                  return "worked";
                },
              },
            }),
          ),
      }),
    );
    const delegated = drain(delegate.run("Delegated task", {}));
    await entered.promise;

    const ownUser: PlatypusUIMessage = {
      id: "own-user",
      role: "user",
      parts: [{ type: "text", text: "Own task" }],
    };
    const ownState: { messages: PlatypusUIMessage[] } = {
      messages: [ownUser],
    };
    const ownSink = new AgentSessionSink({
      orgId: "org-1",
      workspaceId: "ws-1",
      ownerId: "u1",
      message: ownUser,
      parentId: null,
      agentId: "child-agent",
    });
    const ownRun = startRun({
      runId: "own-session-1",
      onTerminate: async ({ status, error, stats }) => {
        await ownSink.onFinish({
          runId: "own-session-1",
          status,
          messages: ownState.messages,
          stats,
          ...(error ? { error } : {}),
        });
      },
    });
    await ownRun.trackStart(
      ownSink.onStart({ runId: "own-session-1", messages: [ownUser] }),
    );
    await ownSink.onResolved({
      runId: "own-session-1",
      plan: {
        resolved: { agentId: "child-agent", providerId: "p-1", modelId: "m" },
        resolvedModelId: "m" as ResolvedRunPlan["resolvedModelId"],
      },
    });
    await driveOnce({
      plan: {
        model: modelOf(step(text("t1", "Own answer."))),
        tools: {},
        usageModel: TEST_USAGE_MODEL,
        maxSteps: 3,
      },
      prompt: "Own task",
      run: ownRun,
      onSnapshot: (message) => {
        ownState.messages = [ownUser, message];
      },
    });

    const ownRows = await messages("own-session-1");
    expect(ownRows.map((row) => row.role)).toEqual(["user", "assistant"]);
    expect(textOf(ownRows[0])).toBe("Own task");
    expect(textOf(ownRows[1])).toBe("Own answer.");
    const [delegatedWhileRunning] = await sessions();
    expect(delegatedWhileRunning.status).toBe("running");
    const delegatedRowsWhileRunning = await messages(delegatedWhileRunning.id);
    expect(textOf(delegatedRowsWhileRunning[0])).toBe("Delegated task");
    expect(
      delegatedRowsWhileRunning.some((row) => textOf(row).includes("Own")),
    ).toBe(false);
    expect(ownRows.some((row) => textOf(row).includes("Delegated"))).toBe(
      false,
    );

    release.resolve();
    const delegatedResult = await delegated;
    expect(delegatedResult.error).toBeUndefined();
    const ownAfter = await messages("own-session-1");
    expect(ownAfter.map(textOf)).toEqual(ownRows.map(textOf));
    const delegatedRow = (await sessions())[0];
    expect(delegatedRow.status).toBe("succeeded");
    const delegatedAfter = await messages(delegatedRow.id);
    expect(textOf(delegatedAfter[0])).toBe("Delegated task");
    expect(textOf(delegatedAfter[1])).toContain("Delegated work");
    expect(textOf(delegatedAfter[1])).toContain("Delegated done.");
  });

  it("gives a Notification created by a delegated Agent the parent Session as its source", async () => {
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRunOf(), {
        plan: {
          model: modelOf(
            step(
              toolCall(
                "tc1",
                "createNotification",
                JSON.stringify({ title: "Heads up", body: "Task done" }),
              ),
              "tool-calls",
            ),
            step(text("t1", "Sent.")),
          ),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
        loadTools: () =>
          Promise.resolve(
            loadedTools(
              createNotificationTools("ws-1", "child-agent", "org-1"),
            ),
          ),
      }),
    );

    const result = await withRunSource(
      { kind: "agentSession", agentSessionId: "parent-1" },
      () => drain(delegate.run("Notify the User", {})),
    );
    expect(result.error).toBeUndefined();
    const rows = await pg.query<{
      agent_id: string;
      source_agent_session_id: string | null;
      source_trigger_run_id: string | null;
      title: string;
      body: string;
    }>(
      `SELECT "agent_id", "source_agent_session_id", "source_trigger_run_id",
              "title", "body"
       FROM "notification"`,
    );
    expect(rows.rows).toEqual([
      {
        agent_id: "child-agent",
        source_agent_session_id: "parent-1",
        source_trigger_run_id: null,
        title: "Heads up",
        body: "Task done",
      },
    ]);
  });

  it("refuses to archive the Agent while its delegated task works, and allows it after", async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRunOf(), {
        plan: {
          model: modelOf(
            step(toolCall("tc1", "work"), "tool-calls"),
            step(text("t1", "Done.")),
          ),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
        loadTools: () =>
          Promise.resolve(
            loadedTools({
              work: {
                inputSchema: z.object({}),
                execute: async () => {
                  entered.resolve();
                  await release.promise;
                  return "worked";
                },
              },
            }),
          ),
      }),
    );

    const running = drain(delegate.run("Keep me busy", {}));
    await entered.promise;
    await expect(
      archiveAgent(
        { kind: "workspace", ctx: { orgId: "org-1", workspaceId: "ws-1" } },
        "child-agent",
      ),
    ).rejects.toThrow("This Agent is replying");
    release.resolve();
    await running;
    await expect(
      archiveAgent(
        { kind: "workspace", ctx: { orgId: "org-1", workspaceId: "ws-1" } },
        "child-agent",
      ),
    ).resolves.toBeUndefined();
  });

  it("refuses to detach a Shared Agent while its delegated task works, and allows it after", async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRunOf(), {
        id: "shared-child",
        name: "Shared Child",
        plan: {
          model: modelOf(
            step(toolCall("tc1", "work"), "tool-calls"),
            step(text("t1", "Done.")),
          ),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
        loadTools: () =>
          Promise.resolve(
            loadedTools({
              work: {
                inputSchema: z.object({}),
                execute: async () => {
                  entered.resolve();
                  await release.promise;
                  return "worked";
                },
              },
            }),
          ),
      }),
    );

    const running = drain(delegate.run("Keep shared busy", {}));
    await entered.promise;
    const detach = () =>
      detachResource({ kind: "workspace" }, "org-1", {
        resourceType: "agent",
        resourceId: "shared-child",
        workspaceId: "ws-1",
      });
    await expect(detach()).rejects.toThrow(
      "This Agent is replying in this Workspace",
    );
    release.resolve();
    await running;
    await expect(detach()).resolves.toBeUndefined();
  });
});

describe("a delegated task's own lifetime", () => {
  const toolScope: ToolSessionScope = {
    orgId: "org-1",
    workspaceId: "ws-1",
    userId: "u1",
    frontendUrl: "http://localhost:3000",
    sessionId: "parent-1",
    timezone: "Australia/Melbourne",
  };
  const queries: ToolSessionQueries = {
    getMcp: () => Promise.resolve(null),
    saveMcpToolListing: () => Promise.resolve(),
    setMcpFetchFailedAt: () => Promise.resolve(),
  };

  const withOwnToolSession = async <T>(
    model: MockLanguageModelV3,
    work: (signal?: AbortSignal) => Promise<string>,
    test: (ctx: {
      delegate: ReturnType<typeof createSubAgentDelegate>;
      dispose: ReturnType<typeof vi.fn>;
      parentAbort: AbortController;
      parentSession: Awaited<ReturnType<typeof openToolSession>>;
    }) => Promise<T>,
  ): Promise<T> => {
    workHandler.current = work;
    const parentAbort = new AbortController();
    const parentSession = await openToolSession(toolScope, undefined, queries, {
      signal: parentAbort.signal,
      interactive: true,
    });
    const dispose = vi.fn();
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRunOf(), {
        plan: {
          model,
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
        loadTools: async (sessionId, load) => {
          const opened = await openSubAgentToolSession(
            parentSession,
            toolScope,
            { id: "child-agent", toolSetIds: [LIFETIME_TOOLSET_ID] },
            sessionId,
            undefined,
            queries,
            load,
          );
          return {
            tools: opened.tools,
            readOnlyToolNames: opened.readOnlyToolNames,
            gateScope: opened.gateScope,
            unloadedToolSets: opened.unloadedToolSets,
            dispose: async () => {
              dispose();
              await opened.dispose();
            },
          };
        },
      }),
    );
    try {
      return await test({ delegate, dispose, parentAbort, parentSession });
    } finally {
      workHandler.current = undefined;
      await parentSession.dispose();
    }
  };

  it("finishes its delegated Session with its reply saved when nobody reads its progress", async () => {
    const delegate = createSubAgentDelegate(
      delegateOptions(parentRunOf(), {
        plan: {
          model: modelOf(step(text("t1", "Unwatched answer."))),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
      }),
    );

    const task = delegate.start("Work alone", {
      cancelWithParent: true,
      closeToolsWithParentSession: true,
    });
    const outcome = await task.outcome;

    expect(outcome).toEqual({
      status: "succeeded",
      text: "Unwatched answer.",
    });
    const [child] = await sessions();
    expect(child.status).toBe("succeeded");
    const reply = (await messages(child.id)).find(
      (row) => row.role === "assistant",
    );
    expect(textOf(reply)).toBe("Unwatched answer.");
  });

  it("finishes with both options off after its parent Turn ends and its parent Tool session closes", async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await withOwnToolSession(
      toolThenAnswerModel(),
      async () => {
        entered.resolve();
        await release.promise;
        return "worked";
      },
      async ({ delegate, dispose, parentAbort, parentSession }) => {
        const task = delegate.start("Outlive the parent", {
          abortSignal: parentAbort.signal,
          cancelWithParent: false,
          closeToolsWithParentSession: false,
        });
        await entered.promise;
        parentAbort.abort(new Error("Parent turn ended"));
        await parentSession.dispose();
        release.resolve();

        const outcome = await task.outcome;
        expect(outcome).toEqual({ status: "succeeded", text: "Done." });
        expect(dispose).toHaveBeenCalledTimes(1);
        const [child] = await sessions();
        expect(child.status).toBe("succeeded");
      },
    );
  });

  it("closes its own Tool session exactly once when it fails", async () => {
    await withOwnToolSession(
      failingModel("Child model failed"),
      () => Promise.resolve("unused"),
      async ({ delegate, dispose }) => {
        const task = delegate.start("Fail", {
          cancelWithParent: false,
          closeToolsWithParentSession: false,
        });
        const outcome = await task.outcome;
        expect(outcome.status).toBe("failed");
        expect(dispose).toHaveBeenCalledTimes(1);
      },
    );
  });

  it("closes its own Tool session exactly once when it is stopped", async () => {
    const entered = Promise.withResolvers<void>();
    await withOwnToolSession(
      modelOf(step(toolCall("tc1", "work"), "tool-calls")),
      (signal) => {
        entered.resolve();
        return new Promise((_resolve, reject) => {
          signal?.addEventListener(
            "abort",
            () => reject(new Error("aborted")),
            { once: true },
          );
        });
      },
      async ({ delegate, dispose }) => {
        const task = delegate.start("Stop me", {
          cancelWithParent: false,
          closeToolsWithParentSession: false,
        });
        await entered.promise;
        expect(runRegistry.cancel(task.sessionId)).toBe(true);
        const outcome = await task.outcome;
        expect(outcome.status).toBe("stoppedByUser");
        expect(dispose).toHaveBeenCalledTimes(1);
      },
    );
  });
});

describe("the parent message's delegated Session reference", () => {
  const parentAgentPlan: ResolvedRunPlan = {
    resolved: { agentId: "parent-agent", providerId: "p-1", modelId: "m" },
    resolvedModelId: "m" as ResolvedRunPlan["resolvedModelId"],
  };

  const runParentWithDelegate = async ({
    childLoadTools,
    parentSessionId,
    childModel,
    onSnapshot,
  }: {
    childLoadTools: (sessionId: string) => Promise<LoadedSubAgentTools>;
    parentSessionId: string;
    childModel?: MockLanguageModelV3;
    onSnapshot?: (message: PlatypusUIMessage) => void;
  }) => {
    const userMessage: PlatypusUIMessage = {
      id: "u1",
      role: "user",
      parts: [{ type: "text", text: "Go" }],
    };
    const state: { messages: PlatypusUIMessage[] } = {
      messages: [userMessage],
    };
    const sink = new AgentSessionSink({
      orgId: "org-1",
      workspaceId: "ws-1",
      ownerId: "u1",
      message: userMessage,
      parentId: null,
      agentId: "parent-agent",
    });
    const parent = startRun({
      runId: parentSessionId,
      onTerminate: async ({ status, error, stats }) => {
        await sink.onFinish({
          runId: parentSessionId,
          status,
          messages: state.messages,
          stats,
          ...(error ? { error } : {}),
        });
      },
    });
    await parent.trackStart(
      sink.onStart({ runId: parentSessionId, messages: [userMessage] }),
    );
    await sink.onResolved({ runId: parentSessionId, plan: parentAgentPlan });

    const recorded = new Map<string, string>();
    const parentRun = parentRunOf(parentSessionId, {
      setDelegateUsage: parent.setDelegateUsage,
      setDelegatedSession: (toolCallId, sessionId) => {
        parent.setDelegatedSession(toolCallId, sessionId);
        recorded.set(toolCallId, sessionId);
      },
    });
    const child = createSubAgentDelegate(
      delegateOptions(parentRun, {
        loadTools: childLoadTools,
        plan: {
          model: childModel ?? modelOf(step(text("t1", "Child answer."))),
          usageModel: TEST_USAGE_MODEL,
          maxSteps: DEFAULT_AGENT_MAX_STEPS,
        },
      }),
    );
    const childTool = createDelegateTool([child]);
    await driveOnce({
      plan: {
        model: modelOf(
          step(
            toolCall(
              "call-1",
              DELEGATE_TOOL_NAME,
              JSON.stringify({ subAgent: "Child", task: "Do it" }),
            ),
            "tool-calls",
          ),
          step(text("p1", "Parent answer.")),
        ),
        tools: { [DELEGATE_TOOL_NAME]: childTool },
        usageModel: TEST_USAGE_MODEL,
        maxSteps: 3,
      },
      prompt: "Delegate",
      run: parent,
      onSnapshot: (message) => {
        state.messages = [userMessage, message];
        onSnapshot?.(message);
      },
    });
    return { parentSessionId, recorded };
  };

  it("records the mapping after onStart and persists it on the parent's reply, including after a failure", async () => {
    const ok = await runParentWithDelegate({
      parentSessionId: "parent-meta-ok",
      childLoadTools: () => Promise.resolve(loadedTools()),
    });
    const childOk = (await sessions())[0];
    expect(ok.recorded.get("call-1")).toBe(childOk.id);
    const parentReply = (await messages("parent-meta-ok")).find(
      (row) => row.role === "assistant",
    );
    expect(parentReply?.metadata?.delegatedSessions).toEqual({
      "call-1": childOk.id,
    });
    expect(
      parentReply?.parts.find(
        (part) => part.type === `tool-${DELEGATE_TOOL_NAME}`,
      ),
    ).toMatchObject({
      state: "output-available",
      output: { entries: [], text: "Child answer." },
    });

    await pg.exec(`DELETE FROM "agent_session"`);
    const failed = await runParentWithDelegate({
      parentSessionId: "parent-meta-fail",
      childLoadTools: () => Promise.reject(new Error("No tools today")),
    });
    const childFailed = (await sessions())[0];
    expect(failed.recorded.get("call-1")).toBe(childFailed.id);
    const failedParentReply = (await messages("parent-meta-fail")).find(
      (row) => row.role === "assistant",
    );
    expect(failedParentReply?.metadata?.delegatedSessions).toEqual({
      "call-1": childFailed.id,
    });
    expect(failedParentReply?.parts).toContainEqual(
      expect.objectContaining({
        type: `tool-${DELEGATE_TOOL_NAME}`,
        state: "output-error",
      }),
    );
    expect(JSON.stringify(failedParentReply)).not.toContain('"entries"');
  });

  it("puts the mapping on the parent message as soon as onStart commits, while Tools still load", async () => {
    const held = Promise.withResolvers<LoadedSubAgentTools>();
    const seen = Promise.withResolvers<unknown>();
    const parent = runParentWithDelegate({
      parentSessionId: "parent-meta-loading",
      childLoadTools: () => held.promise,
      onSnapshot: (message) => {
        const mapping = message.metadata?.delegatedSessions;
        if (mapping) seen.resolve(mapping);
      },
    });
    const mapping = await seen.promise;
    const [child] = await sessions();
    expect(child.status).toBe("running");
    expect(mapping).toEqual({ "call-1": child.id });
    held.resolve(loadedTools());
    await parent;
  });

  it("puts the mapping on the parent message while the delegated task is still running", async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let sawDuringRun: unknown;
    const seen = Promise.withResolvers<void>();
    const parent = runParentWithDelegate({
      parentSessionId: "parent-meta-running",
      childModel: modelOf(
        step(
          [...text("t1", "Child working"), ...toolCall("w1", "work")],
          "tool-calls",
        ),
        step(text("t2", "Child done")),
      ),
      childLoadTools: () =>
        Promise.resolve(
          loadedTools({
            work: {
              inputSchema: z.object({}),
              execute: async () => {
                entered.resolve();
                await release.promise;
                return "worked";
              },
            },
          }),
        ),
      onSnapshot: (message) => {
        const mapping = message.metadata?.delegatedSessions;
        if (mapping && sawDuringRun === undefined) {
          sawDuringRun = mapping;
          seen.resolve();
        }
      },
    });
    await entered.promise;
    await seen.promise;
    const [child] = await sessions();
    expect(child.status).toBe("running");
    expect(sawDuringRun).toEqual({ "call-1": child.id });
    release.resolve();
    const done = await parent;
    expect(done.recorded.get("call-1")).toBe(child.id);
  });
});
