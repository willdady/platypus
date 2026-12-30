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
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { mockSession, useTempDiskStorage } from "../test-utils.ts";
import { registerToolGate } from "../tool-gates/index.ts";
import type { SubAgentActivity } from "@platypus/schemas";
import { trigger as triggerTable } from "../db/schema.ts";
import type { Delegation, RunStats } from "../runs/types.ts";
import { registerToolSet } from "../tools/index.ts";
import { getStorage } from "../storage/index.ts";
import { canonicalStorageKeyFromUrl } from "../storage/file-reference.ts";
import { agentSessionStorageKeyPrefix } from "../storage/keys.ts";
import { createArtifactTools } from "../tools/artifacts.ts";
import { createNotificationTools } from "../tools/notification.ts";

const TOOLSET = "test.delegated-turn-2708";
const FACT = "Olive prefers trains.";
const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
const RECAP = "Child and Olive talked about ferries.";

const {
  holder,
  models,
  toolSet,
  prompts,
  offered,
  authorised,
  checked,
  summariser,
} = vi.hoisted(() => ({
  summariser: {
    write: (_options: LanguageModelV3CallOptions): Promise<string> =>
      Promise.reject(new Error("no generation")),
    prompts: [] as string[],
  },
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  models: new Map<string, MockLanguageModelV3>(),
  prompts: new Map<string, LanguageModelV3CallOptions["prompt"][]>(),
  offered: new Map<string, string[]>(),
  authorised: { then: () => {} },
  checked: { then: (): Promise<void> => Promise.resolve() },
  toolSet: {
    load: () => Promise.resolve(),
    work: (_signal?: AbortSignal): Promise<string> => Promise.resolve("ok"),
    loads: 0,
    closes: 0,
  },
}));

registerToolSet(TOOLSET, {
  name: "Delegated Turn test",
  category: "Test",
  description: "Tools a test can hold, fail and watch closing",
  buildTurnTools: async (context) => {
    toolSet.loads += 1;
    context.registerCloser(
      () => {
        toolSet.closes += 1;
        return Promise.resolve();
      },
      { toolSetId: TOOLSET },
    );
    await toolSet.load();
    return {
      ...createNotificationTools(
        context.workspaceId,
        context.agentId,
        context.orgId,
      ),
      work: {
        inputSchema: z.object({}),
        execute: (_input: unknown, options: { abortSignal?: AbortSignal }) =>
          toolSet.work(options.abortSignal),
      },
      gated: {
        inputSchema: z.object({}),
        execute: () => Promise.resolve("ran without approval"),
      },
    };
  },
});

registerToolSet("test.artifacts", {
  name: "Artifacts",
  category: "Test",
  description: "The real Artifact Tools; tests load no plugins",
  buildTurnTools: ({ workspaceId, agentId, sessionId }) =>
    Promise.resolve(createArtifactTools(workspaceId, sessionId, agentId)),
});

registerToolGate({
  id: "test.ask-2708",
  name: "Asks about gated",
  timeoutMs: 1_000,
  evaluate: (call) =>
    call.toolName === "gated"
      ? { verdict: "ask", reason: "needs a person" }
      : { verdict: "allow" },
});

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

// why: lets a test cancel a parent at the one moment nothing else marks: limits read, start not yet asked for
vi.mock("./delegated-authority.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./delegated-authority.ts")>();
  return {
    delegatedAuthority: async (
      ...args: Parameters<typeof actual.delegatedAuthority>
    ) => {
      const authority = await actual.delegatedAuthority(...args);
      authorised.then();
      return authority;
    },
  };
});

// why: changes what is stored after the early check of a continued Session and before its claim
vi.mock("./continue-delegated.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./continue-delegated.ts")>();
  return {
    ...actual,
    requireContinuable: async (
      ...args: Parameters<typeof actual.requireContinuable>
    ) => {
      const session = await actual.requireContinuable(...args);
      if (!args[2]?.forUpdate) await checked.then();
      return session;
    },
  };
});

vi.mock("./provider.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./provider.ts")>()),
  openProvider: () => ({
    languageModel: (modelId: string) => {
      const model = models.get(modelId);
      if (!model) throw new Error(`No mock model for ${modelId}`);
      return model;
    },
    searchTools: () => ({
      web_search: {
        inputSchema: z.object({}),
        execute: () => Promise.resolve("found"),
      },
    }),
  }),
}));

useTempDiskStorage();

const { archiveAgent } = await import("./agent.ts");
const { detachResource } = await import("./attachment.ts");
const { listArtifacts } = await import("./artifact.ts");
const { startTurn, delegationFrom } = await import("./turn-start.ts");
const { fireTrigger } = await import("./trigger-firing.ts");
const { createDelegateTool } = await import("../tools/sub-agent.ts");
const { AgentSessionSink } =
  await import("../runs/sinks/agent-session-sink.ts");
const { delegatedAuthority } = await import("./delegated-authority.ts");
const { runRegistry } = await import("../runs/run-registry.ts");
const { workspaceScopeForA2a } = await import("../scope.ts");
const { default: app } = await import("../server.ts");
const { DELEGATE_TOOL_NAME, LOAD_SKILL_TOOL_NAME } =
  await import("../tools/turn-tool-names.ts");
const { switchActivePath } = await import("./agent-session-messages.ts");
const { currentCausingAgents, currentOriginatingTrigger } =
  await import("../event-causation.ts");
const { SUMMARY_PART_LABEL } = await import("./agent-session-summary.ts");
const { createDelegatedTaskTools } =
  await import("../tools/delegated-tasks.ts");
const { SUB_AGENT_HANDOVER_INSTRUCTION } = await import("../system-prompt.ts");
const {
  delegatedSessionLine,
  SUB_AGENT_STEP_LIMIT_NOTE,
  SUB_AGENT_STOPPED_NOTE,
  SUB_AGENT_TRUNCATION_NOTE,
} = await import("./task-result.ts");

const ORG = "org-1";
const WORKSPACE = "ws-1";
const OWNER = "owner-1";
const PARENT = "parent-agent";
const CHILD = "child-agent";
const SESSION = "session-1";
const BASE = `/organizations/${ORG}/workspaces/${WORKSPACE}/sessions`;

const USAGE = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 4, text: 4, reasoning: undefined },
};

const SUMMARY_USAGE = {
  inputTokens: { ...USAGE.inputTokens, total: 120, noCache: 120 },
  outputTokens: { total: 40, text: 40, reasoning: undefined },
};

type Reply = { stream: ReadableStream<LanguageModelV3StreamPart> };
type Step = (options: LanguageModelV3CallOptions) => Promise<Reply>;

const stream = (
  parts: LanguageModelV3StreamPart[],
  unified: "stop" | "tool-calls" | "length",
): Promise<Reply> =>
  Promise.resolve({
    stream: convertArrayToReadableStream<LanguageModelV3StreamPart>([
      { type: "stream-start", warnings: [] },
      ...parts,
      { type: "finish", finishReason: { unified, raw: unified }, usage: USAGE },
    ]),
  });

const written = (text: string, id = "t"): LanguageModelV3StreamPart[] => [
  { type: "text-start", id },
  { type: "text-delta", id, delta: text },
  { type: "text-end", id },
];

const called = (
  toolName: string,
  toolCallId: string,
  input: object = {},
): LanguageModelV3StreamPart[] => [
  { type: "tool-input-start", id: toolCallId, toolName },
  { type: "tool-input-end", id: toolCallId },
  { type: "tool-call", toolCallId, toolName, input: JSON.stringify(input) },
];

const says = (text: string) => stream(written(text), "stop");

const calls = (toolName: string, toolCallId: string, input: object = {}) =>
  stream(called(toolName, toolCallId, input), "tool-calls");

const saysThenCalls = (text: string, toolCallId: string) =>
  stream([...written(text), ...called("work", toolCallId)], "tool-calls");

const delegates = (task = "Look") =>
  calls(DELEGATE_TOOL_NAME, "call-1", { subAgent: "Child", task });

const modelRuns = (modelId: string, ...steps: Step[]) => {
  let call = 0;
  models.set(
    modelId,
    new MockLanguageModelV3({
      doStream: (options) => {
        prompts.set(modelId, [...(prompts.get(modelId) ?? []), options.prompt]);
        offered.set(
          modelId,
          (options.tools ?? []).map((tool) => tool.name),
        );
        const step = steps.at(call);
        call += 1;
        return step
          ? step(options)
          : Promise.reject(new Error(`Unexpected call ${call} of ${modelId}`));
      },
      doGenerate: async (options) => {
        summariser.prompts.push(JSON.stringify(options.prompt));
        return {
          content: [{ type: "text", text: await summariser.write(options) }],
          finishReason: { unified: "stop", raw: "stop" },
          usage: SUMMARY_USAGE,
          warnings: [],
        };
      },
    }),
  );
};

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('${OWNER}', 'Olive', 'olive@example.com', true, now(), now()),
             ('owner-2', 'Noah', 'noah@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('${ORG}', 'Acme');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role")
      VALUES ('m-owner', '${ORG}', '${OWNER}', 'member');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('${WORKSPACE}', '${ORG}', '${OWNER}', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id", "search_source")
      VALUES ('p1', '${ORG}', 'Provider', 'OpenAI', 'key', '[{"id":"parent-model","passthroughFileTypes":[]},{"id":"child-model","passthroughFileTypes":[]}]'::jsonb, 'parent-model', 'native');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-1', '${WORKSPACE}', 'provider', 'p1');
    INSERT INTO "skill" ("id", "workspace_id", "name", "description", "body")
      VALUES ('skill-1', '${WORKSPACE}', 'pirate', 'Talks like a pirate', 'Say arr.');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "sub_agent_ids", "skill_ids", "search")
      VALUES ('grandchild', '${WORKSPACE}', 'p1', 'Grandchild', 'Helps', 'child-model', '[]', '[]', false),
             ('${CHILD}', '${WORKSPACE}', 'p1', 'Child', 'Works', 'child-model', '["grandchild"]', '["skill-1"]', true),
             ('${PARENT}', '${WORKSPACE}', 'p1', 'Parent', 'Coordinates', 'parent-model', '["${CHILD}"]', '[]', false);
    INSERT INTO "user_fact" ("id", "workspace_id", "text", "author")
      VALUES ('fact-1', '${WORKSPACE}', '${FACT}', 'user');
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubEnv("MAX_AUTOMATIC_TURNS", "0");
  models.clear();
  prompts.clear();
  offered.clear();
  Object.assign(toolSet, {
    load: () => Promise.resolve(),
    work: () => Promise.resolve("ok"),
    loads: 0,
    closes: 0,
  });
  authorised.then = () => {};
  checked.then = () => Promise.resolve();
  summariser.write = () => Promise.reject(new Error("no generation"));
  summariser.prompts = [];
  mockSession({
    id: OWNER,
    name: "Olive",
    email: "olive@example.com",
    role: "user",
  });
  await pg.exec(`
    DELETE FROM "agent_session";
    DELETE FROM "notification";
    DELETE FROM "artifact";
    DELETE FROM "attachment" WHERE "resource_type" = 'agent';
    DELETE FROM "trigger";
    DELETE FROM "a2a_endpoint";
    UPDATE "workspace" SET "owner_id" = '${OWNER}', "memory_extraction_provider_id" = NULL;
    UPDATE "agent" SET "tool_set_ids" = '[]'::jsonb;
    UPDATE "agent" SET "tool_set_ids" = '["${TOOLSET}"]'::jsonb WHERE "id" = '${CHILD}';
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "last_turn_at")
      VALUES ('earlier', '${WORKSPACE}', '${CHILD}', now());
    INSERT INTO "agent_session_recap" ("agent_session_id", "recap", "covered_messages")
      VALUES ('earlier', '${RECAP}', '[]');
  `);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const { runId } of runRegistry.heldRuns()) runRegistry.cancel(runId);
  await runRegistry.whenIdle(6_000);
});

const memoryOn = () =>
  pg.exec(`UPDATE "workspace" SET "memory_extraction_provider_id" = 'p1'`);

const ownerScope = () => ({
  principal: { kind: "user" as const, userId: OWNER, name: "Olive" },
  orgId: ORG,
  workspaceId: WORKSPACE,
  isWorkspaceOwner: true,
});

const message = (id: string, text = "Hello") => ({
  id,
  role: "user" as const,
  parts: [{ type: "text" as const, text }],
});

const submit = async () => {
  const response = await startTurn({
    scope: ownerScope(),
    agentSessionId: SESSION,
    request: {
      trigger: "submit",
      agentId: PARENT,
      message: message("u-1"),
      parentId: null,
    },
    includeMemories: true,
    origin: "http://backend",
    caller: "owner",
  });
  void response.body?.cancel();
};

const parentDelegates = (task?: string) =>
  modelRuns(
    "parent-model",
    () => delegates(task),
    () => says("Started."),
  );

const child = async () => {
  const { rows } = await pg.query<{
    id: string;
    status: string;
    memory_snapshot: string | null;
  }>(
    `SELECT "id", "status", "memory_snapshot" FROM "agent_session"
     WHERE "parent_agent_session_id" IS NOT NULL`,
  );
  expect(rows).toHaveLength(1);
  return rows[0];
};

const replyOf = async (agentSessionId: string) =>
  (
    await pg.query<{
      parts: Array<Record<string, unknown>>;
      metadata: Record<string, unknown> | null;
    }>(
      `SELECT "parts", "metadata" FROM "agent_session_message"
       WHERE "agent_session_id" = $1 AND "role" = 'assistant'`,
      [agentSessionId],
    )
  ).rows.at(-1);

const parentEnded = () =>
  vi.waitFor(
    async () => {
      const { rows } = await pg.query<{ status: string }>(
        `SELECT "status" FROM "agent_session" WHERE "id" = '${SESSION}'`,
      );
      expect(rows[0]?.status).toBe("succeeded");
    },
    { timeout: 10_000 },
  );

const taskResult = () =>
  vi.waitFor(
    async () => {
      const { rows } = await pg.query<{
        task_outcome: string;
        parts: Array<{ text?: string }>;
      }>(
        `SELECT "task_outcome", "parts" FROM "agent_session_inbox"
         WHERE "agent_session_id" = '${SESSION}'`,
      );
      expect(rows).toHaveLength(1);
      expect(runRegistry.heldRuns()).toEqual([]);
      return { outcome: rows[0].task_outcome, text: rows[0].parts[0]?.text };
    },
    { timeout: 10_000 },
  );

const systemOf = (modelId: string) => {
  const first = prompts.get(modelId)?.[0]?.[0];
  return first?.role === "system" ? first.content : "";
};

const abortedOnly = (signal: AbortSignal | undefined) =>
  new Promise<never>((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(new Error("aborted")), {
      once: true,
    });
  });

describe("a task delegated from the User's own Session", () => {
  it("returns from the Tool while the Sub-Agent's Tool set is still connecting", async () => {
    const connected = Promise.withResolvers<void>();
    toolSet.load = () => connected.promise;
    parentDelegates();
    modelRuns("child-model", () => says("Found it."));

    await submit();
    await parentEnded();

    expect(toolSet.loads).toBe(1);
    expect(prompts.get("child-model")).toBeUndefined();
    const { id, status } = await child();
    expect(status).toBe("running");
    const reply = await replyOf(SESSION);
    expect(reply?.metadata?.delegatedSessions).toEqual({ "call-1": id });
    expect(
      reply?.parts.find((part) => part.type === `tool-${DELEGATE_TOOL_NAME}`),
    ).toMatchObject({ output: { entries: [], started: true } });

    connected.resolve();
    expect(await taskResult()).toEqual({
      outcome: "succeeded",
      text: "Found it.",
    });
    expect((await child()).status).toBe("succeeded");
  });

  it("stops while its Tool set is still connecting, without calling the model", async () => {
    const connected = Promise.withResolvers<void>();
    toolSet.load = () => connected.promise;
    parentDelegates();
    modelRuns("child-model", () => says("Never."));
    await submit();
    await parentEnded();

    const stop = await app.request(`${BASE}/${(await child()).id}/cancel`, {
      method: "POST",
    });
    expect(stop.status).toBe(200);
    connected.resolve();

    const { outcome, text } = await taskResult();
    expect(outcome).toBe("stopped");
    expect(text).toContain("the user stopped this task before it finished");
    expect((await child()).status).toBe("cancelled");
    expect(prompts.get("child-model")).toBeUndefined();
    expect(toolSet.closes).toBe(1);
  });

  it("reports a Tool set that fails to load in the words a model error gets", async () => {
    toolSet.load = () =>
      Promise.reject(
        new APICallError({
          message: "raw provider text",
          url: "https://example.com",
          requestBodyValues: {},
          statusCode: 401,
        }),
      );
    parentDelegates();
    modelRuns("child-model", () => says("Never."));
    await submit();

    expect(await taskResult()).toEqual({
      outcome: "failed",
      text: 'Sub-agent "Child" did not complete: AI provider authentication failed. Your API key may be invalid or expired.',
    });
    expect((await child()).status).toBe("failed");
    expect(toolSet.closes).toBe(1);
  });

  it("outlives its parent's Turn and closes its Tools once, after it ends", async () => {
    const release = Promise.withResolvers<string>();
    const working = Promise.withResolvers<void>();
    toolSet.work = () => {
      working.resolve();
      return release.promise;
    };
    parentDelegates();
    modelRuns(
      "child-model",
      () => calls("work", "w-1"),
      () => says("Done."),
    );
    await submit();
    await working.promise;
    await parentEnded();
    expect(toolSet.closes).toBe(0);

    release.resolve("worked");
    expect(await taskResult()).toEqual({ outcome: "succeeded", text: "Done." });
    expect(toolSet.closes).toBe(1);
  });

  it.each(["fails", "is stopped"])(
    "closes its Tools once when it %s",
    async (how) => {
      const working = Promise.withResolvers<void>();
      toolSet.work = (signal) => {
        working.resolve();
        return abortedOnly(signal);
      };
      parentDelegates();
      modelRuns("child-model", () =>
        how === "fails"
          ? Promise.reject(new Error("Child model failed"))
          : calls("work", "w-1"),
      );
      await submit();
      await parentEnded();
      if (how === "is stopped") {
        await working.promise;
        expect(runRegistry.cancel((await child()).id)).toBe(true);
      }

      expect((await taskResult()).outcome).toBe(
        how === "fails" ? "failed" : "stopped",
      );
      expect(toolSet.closes).toBe(1);
    },
  );

  it("ends as failed when it goes quiet for longer than the step timeout", async () => {
    vi.stubEnv("CHAT_PER_STEP_TIMEOUT_MS", "1000");
    parentDelegates();
    modelRuns("child-model", ({ abortSignal }) => abortedOnly(abortSignal));
    await submit();

    const { outcome, text } = await taskResult();
    expect(outcome).toBe("failed");
    expect(text).toContain("exceeded per-step timeout of 1000ms");
  });

  it("ends as failed when it repeats a Tool call without progress", async () => {
    parentDelegates();
    modelRuns(
      "child-model",
      ...Array.from(
        { length: 6 },
        (_, index) => () => calls("work", `w-${index}`),
      ),
    );
    await submit();

    const { outcome, text } = await taskResult();
    expect(outcome).toBe("failed");
    expect(text).toContain("without making progress");
  });

  it("refuses a Tool call its gate would ask a person about", async () => {
    parentDelegates();
    modelRuns(
      "child-model",
      () => calls("gated", "g-1"),
      () => says("I could not run it."),
    );
    await submit();

    expect((await taskResult()).outcome).toBe("succeeded");
    const answered = JSON.stringify(prompts.get("child-model")?.[1]);
    expect(answered).toContain("needs a person");
    expect(answered).not.toContain("ran without approval");
  });

  it("gets User facts and no recaps with Memory on, and neither with it off", async () => {
    await memoryOn();
    parentDelegates();
    modelRuns("child-model", () => says("Found it."));
    await submit();
    await taskResult();

    expect(systemOf("child-model")).toContain(FACT);
    expect(systemOf("child-model")).not.toContain(RECAP);
    expect(JSON.parse((await child()).memory_snapshot ?? "")).toEqual({
      facts: [{ id: "fact-1", text: FACT }],
      recaps: [],
    });

    await pg.exec(`
      DELETE FROM "agent_session" WHERE "id" = '${SESSION}';
      UPDATE "workspace" SET "memory_extraction_provider_id" = NULL;
    `);
    prompts.clear();
    parentDelegates();
    modelRuns("child-model", () => says("Found it."));
    await submit();
    await taskResult();

    expect(systemOf("child-model")).not.toContain(FACT);
    expect(systemOf("child-model")).not.toContain(RECAP);
  });

  it("can't delegate, search past Sessions or change facts, and is told it does a delegated task for the User", async () => {
    await memoryOn();
    parentDelegates();
    modelRuns("child-model", () => says("Found it."));
    await submit();
    await taskResult();

    expect(offered.get("child-model")?.sort()).toEqual([
      "convertTimezone",
      "createNotification",
      "deleteNotification",
      "gated",
      "getCurrentTime",
      "listNotifications",
      "loadSkill",
      "readSkillFile",
      "updateNotification",
      "web_search",
      "work",
    ]);
    const system = systemOf("child-model");
    expect(system).toContain(SUB_AGENT_HANDOVER_INSTRUCTION);
    expect(system).toContain(
      `This run was initiated on behalf of "Olive" (id \`${OWNER}\`)`,
    );
    expect(system).not.toContain("Grandchild");
  });

  it("reads a task that starts with a Skill's name as plain text", async () => {
    parentDelegates("/pirate Look");
    modelRuns("child-model", () => says("Found it."));
    await submit();
    await taskResult();

    expect(prompts.get("child-model")?.[0]?.slice(1)).toEqual([
      expect.objectContaining({
        role: "user",
        content: [expect.objectContaining({ text: "/pirate Look" })],
      }),
    ]);
    expect(JSON.stringify(prompts.get("child-model")?.[0])).not.toContain(
      `"toolName":"${LOAD_SKILL_TOOL_NAME}"`,
    );
  });

  it("gives a Notification the parent Session as its source", async () => {
    parentDelegates();
    modelRuns(
      "child-model",
      () => calls("createNotification", "n-1", { body: "Heads up" }),
      () => says("Sent."),
    );
    await submit();
    await taskResult();

    const { rows } = await pg.query(
      `SELECT "agent_id", "source_agent_session_id" FROM "notification"`,
    );
    expect(rows).toEqual([
      { agent_id: CHILD, source_agent_session_id: SESSION },
    ]);
  });

  it("shows no preparation time on its reply", async () => {
    parentDelegates();
    modelRuns("child-model", () => says("Found it."));
    await submit();
    await taskResult();

    const metadata = (await replyOf((await child()).id))?.metadata;
    expect(metadata).toMatchObject({ agentId: CHILD });
    expect(metadata).not.toHaveProperty("prepDurationMs");
    expect((await replyOf(SESSION))?.metadata).toHaveProperty("prepDurationMs");
  });

  it("does not start once the Workspace has a new Owner", async () => {
    modelRuns("child-model", () => says("Never."));
    modelRuns(
      "parent-model",
      async () => {
        await pg.exec(`UPDATE "workspace" SET "owner_id" = 'owner-2'`);
        return delegates();
      },
      () => says("It did not start."),
    );
    await submit();
    await parentEnded();

    expect(JSON.stringify(prompts.get("parent-model")?.[1])).toContain(
      "This Workspace has been transferred",
    );
    const { rows } = await pg.query(
      `SELECT "id" FROM "agent_session" WHERE "parent_agent_session_id" IS NOT NULL`,
    );
    expect(rows).toEqual([]);
  });

  it("leaves nothing behind when its parent Session is deleted while it starts", async () => {
    modelRuns("child-model", () => says("Never."));
    parentDelegates();
    const onCancel = runRegistry.onCancel.bind(runRegistry);
    const deleted = Promise.withResolvers<void>();
    // why: a Turn listens for Stop after its limits are read and before its claim
    const spy = vi
      .spyOn(runRegistry, "onCancel")
      .mockImplementation((runId, workspaceId, listener) => {
        if (runId !== SESSION) {
          void pg
            .exec(`DELETE FROM "agent_session" WHERE "id" = '${SESSION}'`)
            .then(() => deleted.resolve());
        }
        return onCancel(runId, workspaceId, listener);
      });
    try {
      await submit();
      await deleted.promise;
      await vi.waitFor(() => expect(runRegistry.heldRuns()).toEqual([]), {
        timeout: 10_000,
      });
    } finally {
      spy.mockRestore();
    }

    const { rows } = await pg.query(
      `SELECT "id" FROM "agent_session" WHERE "id" <> 'earlier'`,
    );
    expect(rows).toEqual([]);
    expect(prompts.get("child-model")).toBeUndefined();
  });

  it("tells the parent when its Session can't be claimed", async () => {
    modelRuns("child-model", () => says("Never."));
    modelRuns(
      "parent-model",
      async () => {
        await pg.exec(
          `UPDATE "agent" SET "archived_at" = now() WHERE "id" = '${CHILD}'`,
        );
        return delegates();
      },
      () => says("It did not start."),
    );
    try {
      await submit();
      await parentEnded();
      expect(JSON.stringify(prompts.get("parent-model")?.[1])).toContain(
        "Agent not found",
      );
    } finally {
      await pg.exec(`UPDATE "agent" SET "archived_at" = NULL`);
    }
  });

  it("loads the Skills of its own Agent", async () => {
    parentDelegates();
    modelRuns(
      "child-model",
      () => calls(LOAD_SKILL_TOOL_NAME, "s-1", { name: "pirate" }),
      () => says("Arr."),
    );
    await submit();
    await taskResult();

    expect(JSON.stringify(prompts.get("child-model")?.[1])).toContain(
      "Say arr.",
    );
  });

  it("stores an Artifact against its own Session, listed for the parent's", async () => {
    await pg.exec(
      `UPDATE "agent" SET "tool_set_ids" = '["test.artifacts"]' WHERE "id" = '${CHILD}'`,
    );
    parentDelegates();
    modelRuns(
      "child-model",
      () =>
        calls("createArtifact", "a-1", {
          title: "Notes",
          type: "markdown",
          content: "From the child",
        }),
      () => says("Done."),
    );
    await submit();
    await taskResult();

    const { rows } = await pg.query(
      `SELECT "source_agent_session_id", "created_by_agent_id" FROM "artifact"`,
    );
    expect(rows).toEqual([
      {
        source_agent_session_id: (await child()).id,
        created_by_agent_id: CHILD,
      },
    ]);
    const listed = await listArtifacts(
      holder.db as unknown as Parameters<typeof listArtifacts>[0],
      { workspaceId: WORKSPACE },
      { limit: 20, offset: 0, sourceAgentSessionId: SESSION },
    );
    expect(listed.results.map(({ title }) => title)).toEqual(["Notes"]);
  });

  it("stores an image it makes under its own Session", async () => {
    parentDelegates();
    modelRuns("child-model", () =>
      stream(
        [
          { type: "file", mediaType: "image/png", data: PIXEL },
          ...written("Drawn."),
        ],
        "stop",
      ),
    );

    await submit();
    await taskResult();

    const { id } = await child();
    const file = (await replyOf(id))?.parts.find(
      (part) => part.type === "file",
    );
    const key = canonicalStorageKeyFromUrl(String(file?.url));
    expect(key).toContain(
      agentSessionStorageKeyPrefix({
        orgId: ORG,
        workspaceId: WORKSPACE,
        agentSessionId: id,
      }),
    );
    const stored = await getStorage().getStream(key!);
    expect(stored).not.toBeNull();
    stored?.stream.destroy();
  });

  describe("while it works", () => {
    const whileWorking = async (during: () => Promise<void>) => {
      const release = Promise.withResolvers<string>();
      const working = Promise.withResolvers<void>();
      toolSet.work = () => {
        working.resolve();
        return release.promise;
      };
      parentDelegates();
      modelRuns(
        "child-model",
        () => saysThenCalls("Delegated work.", "w-1"),
        () => says("Own answer."),
        () => says("Delegated answer."),
      );
      await submit();
      await working.promise;
      try {
        await during();
      } finally {
        release.resolve("worked");
      }
      await taskResult();
    };

    it("lets its Agent answer the User in another Session, neither changing the other", async () => {
      await whileWorking(async () => {
        const response = await startTurn({
          scope: ownerScope(),
          agentSessionId: "own-1",
          request: {
            trigger: "submit",
            agentId: CHILD,
            message: message("own-u"),
            parentId: null,
          },
          includeMemories: true,
          origin: "http://backend",
          caller: "owner",
        });
        void response.body?.cancel();
        await vi.waitFor(async () =>
          expect(JSON.stringify(await replyOf("own-1"))).toContain(
            "Own answer.",
          ),
        );
        expect((await child()).status).toBe("running");
      });

      const own = JSON.stringify((await replyOf("own-1"))?.parts);
      const delegated = JSON.stringify(
        (await replyOf((await child()).id))?.parts,
      );
      expect(own).not.toContain("Delegated");
      expect(delegated).toContain("Delegated work.");
      expect(delegated).toContain("Delegated answer.");
      expect(delegated).not.toContain("Own answer.");
    });

    it("keeps its Agent from being archived, and allows it after", async () => {
      const archive = () =>
        archiveAgent(
          { kind: "workspace", ctx: { orgId: ORG, workspaceId: WORKSPACE } },
          CHILD,
        );
      await whileWorking(() =>
        expect(archive()).rejects.toThrow("This Agent is replying"),
      );
      await expect(archive()).resolves.toBeUndefined();
      await pg.exec(`UPDATE "agent" SET "archived_at" = NULL`);
    });

    it("keeps a Shared Agent from being detached, and allows it after", async () => {
      await pg.exec(`
        UPDATE "agent" SET "workspace_id" = NULL, "organization_id" = '${ORG}', "sub_agent_ids" = '[]', "skill_ids" = '[]' WHERE "id" = '${CHILD}';
        INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
          VALUES ('att-child', '${WORKSPACE}', 'agent', '${CHILD}');
      `);
      const detach = () =>
        detachResource({ kind: "workspace" }, ORG, {
          resourceType: "agent",
          resourceId: CHILD,
          workspaceId: WORKSPACE,
        });
      try {
        await whileWorking(() =>
          expect(detach()).rejects.toThrow(
            "This Agent is replying in this Workspace",
          ),
        );
        // why: the parent Agent's own reference would refuse it too
        await pg.exec(
          `UPDATE "agent" SET "sub_agent_ids" = '[]' WHERE "id" = '${PARENT}'`,
        );
        await expect(detach()).resolves.toBeUndefined();
      } finally {
        await pg.exec(`
          UPDATE "agent" SET "sub_agent_ids" = '["${CHILD}"]' WHERE "id" = '${PARENT}';
          UPDATE "agent" SET "workspace_id" = '${WORKSPACE}', "organization_id" = NULL, "sub_agent_ids" = '["grandchild"]', "skill_ids" = '["skill-1"]' WHERE "id" = '${CHILD}';
        `);
      }
    });
  });

  it.each(["owner", "a2a", "parent"] as const)(
    "takes no further message from a caller of kind %s, while it runs or after",
    async (caller) => {
      const release = Promise.withResolvers<void>();
      parentDelegates();
      modelRuns("child-model", async () => {
        await release.promise;
        return says("Found it.");
      });
      await submit();
      await parentEnded();
      const { id } = await child();
      const write = () =>
        startTurn({
          scope: ownerScope(),
          agentSessionId: id,
          request: {
            trigger: "submit",
            agentId: CHILD,
            message: message("intruder"),
            parentId: null,
          },
          includeMemories: true,
          origin: "http://backend",
          caller,
        });

      await expect(write()).rejects.toThrow("belongs to a delegated task");
      release.resolve();
      await taskResult();
      await expect(write()).rejects.toThrow("belongs to a delegated task");
    },
  );
});

type Chain = "user" | "trigger" | "a2a";

const seedParent = async (chain: Chain, memories = true) => {
  if (chain === "trigger") {
    await pg.exec(`
      INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "include_memories", "config")
        VALUES ('trigger-1', '${WORKSPACE}', '${PARENT}', 'cron', 'Nightly', 'Go', ${memories},
                '{"cronExpression":"0 * * * *","timezone":"UTC","isOneOff":false}');
      INSERT INTO "trigger_run" ("id", "trigger_id", "status") VALUES ('run-1', 'trigger-1', 'running');
      INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "trigger_run_id")
        VALUES ('${SESSION}', '${WORKSPACE}', '${PARENT}', 'run-1');
    `);
  } else if (chain === "a2a") {
    await pg.exec(`
      INSERT INTO "a2a_endpoint" ("id", "workspace_id", "agent_id", "name", "description", "include_memories")
        VALUES ('ep-1', '${WORKSPACE}', '${PARENT}', 'Helper', 'Helps', ${memories});
      INSERT INTO "a2a_token" ("id", "endpoint_id", "name", "token_hash", "token_created_at", "token_expires_at")
        VALUES ('tok-1', 'ep-1', 'Hermes', 'h1', now(), now() + interval '30 days');
      INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "a2a_endpoint_id", "a2a_token_id", "a2a_client_name")
        VALUES ('${SESSION}', '${WORKSPACE}', '${PARENT}', 'ep-1', 'tok-1', 'Hermes');
    `);
  } else {
    await pg.exec(`
      INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
        VALUES ('${SESSION}', '${WORKSPACE}', '${PARENT}');
      INSERT INTO "agent_session_turn"
        ("id", "agent_session_id", "requested_by", "causing_agent_ids", "originating_trigger_id", "status", "started_at", "ended_at")
        VALUES ('turn-1', '${SESSION}', 'user', '["first-agent", "${PARENT}"]', 'trigger-0', 'succeeded', now(), now());
    `);
  }
};

describe("a delegated Turn's limits with no live parent", () => {
  const subAgentOf = (rootPrincipal: object) => ({
    principal: { kind: "subAgent", parentRunId: SESSION, rootPrincipal },
    orgId: ORG,
    workspaceId: WORKSPACE,
    isWorkspaceOwner: true,
  });

  it("come from the User who began the chain, with the loop chain of the Turn that asked", async () => {
    await seedParent("user");
    expect(await delegatedAuthority(SESSION, "turn-1")).toEqual({
      scope: subAgentOf({ kind: "user", userId: OWNER, name: "Olive" }),
      includeMemories: true,
      runSource: { kind: "agentSession", agentSessionId: SESSION },
      causingAgentIds: ["first-agent", PARENT],
      originatingTriggerId: "trigger-0",
    });
  });

  it.each([true, false])(
    "come from the Trigger, with its Memory switch %s",
    async (memories) => {
      await seedParent("trigger", memories);
      expect(await delegatedAuthority(SESSION)).toEqual({
        scope: subAgentOf({
          kind: "trigger",
          triggerId: "trigger-1",
          onBehalfOfUserId: OWNER,
          name: "Olive",
        }),
        includeMemories: memories,
        runSource: { kind: "triggerRun", triggerRunId: "run-1" },
        causingAgentIds: [PARENT],
        originatingTriggerId: "trigger-1",
      });
    },
  );

  it.each([true, false])(
    "come from the A2A client, with its endpoint's Memory switch %s",
    async (memories) => {
      await seedParent("a2a", memories);
      expect(await delegatedAuthority(SESSION)).toEqual({
        scope: subAgentOf({
          kind: "a2a",
          endpointId: "ep-1",
          tokenId: "tok-1",
          name: "Hermes",
          onBehalfOfUserId: OWNER,
        }),
        includeMemories: memories,
        runSource: { kind: "agentSession", agentSessionId: SESSION },
        causingAgentIds: [PARENT],
      });
    },
  );

  it.each<[string, Chain, string, string]>([
    [
      "the parent Session is gone",
      "user",
      `DELETE FROM "agent_session" WHERE "id" = '${SESSION}'`,
      "The Session that delegated this task no longer exists",
    ],
    [
      "the Trigger is gone",
      "trigger",
      `DELETE FROM "trigger"`,
      "The Session that delegated this task no longer exists",
    ],
    [
      "the A2A endpoint is gone",
      "a2a",
      `DELETE FROM "a2a_endpoint"`,
      "The A2A endpoint this task was asked for through no longer exists",
    ],
    [
      "the A2A endpoint is disabled",
      "a2a",
      `UPDATE "a2a_endpoint" SET "enabled" = false`,
      "The A2A endpoint this task was asked for through is disabled",
    ],
    [
      "the A2A token is gone",
      "a2a",
      `DELETE FROM "a2a_token"`,
      "The A2A client that asked for this task no longer has access",
    ],
    [
      "the parent is itself a delegated task",
      "user",
      `UPDATE "agent_session" SET "parent_agent_session_id" = 'earlier' WHERE "id" = '${SESSION}'`,
      "A delegated task can't delegate",
    ],
  ])("are refused when %s", async (_reason, chain, change, refusal) => {
    await seedParent(chain);
    await pg.exec(change);
    await expect(delegatedAuthority(SESSION)).rejects.toThrow(refusal);
  });

  it.each<[Chain, boolean]>([
    ["user", true],
    ["trigger", true],
    ["trigger", false],
    ["a2a", true],
    ["a2a", false],
  ])(
    "hold in the Turn itself for a %s chain with Memory %s",
    async (chain, memories) => {
      await memoryOn();
      await seedParent(chain, memories);
      modelRuns(
        "child-model",
        () => calls("gated", "g-1"),
        () => says("Found it."),
      );
      const { scope, includeMemories, runSource } =
        await delegatedAuthority(SESSION);
      const started = Promise.withResolvers<void>();
      const response = await startTurn({
        scope,
        agentSessionId: "delegated-1",
        request: {
          trigger: "submit",
          agentId: CHILD,
          message: message("task-1"),
          parentId: null,
        },
        includeMemories,
        origin: "http://backend",
        caller: "parent",
        newAgentSession: { agentId: CHILD, parentAgentSessionId: SESSION },
        delegatedBy: {
          parentToolCallId: "call-1",
          runSource,
          watcher: {
            onStarted: () => started.resolve(),
            onEnded: () => undefined,
          },
        },
      });
      void response.body?.cancel();
      await started.promise;
      await vi.waitFor(() => expect(runRegistry.heldRuns()).toEqual([]), {
        timeout: 10_000,
      });

      const system = systemOf("child-model");
      expect(system.includes(FACT)).toBe(memories);
      expect(system).not.toContain(RECAP);
      expect(system.includes('over A2A from the client "Hermes"')).toBe(
        chain === "a2a",
      );
      const tools = offered.get("child-model") ?? [];
      expect(tools).toContain("work");
      // why: the seeded endpoint has web search off
      expect(tools.includes("web_search")).toBe(chain !== "a2a");
      expect(
        tools.filter((name) => /delegat|session|fact/i.test(name)),
      ).toEqual([]);
      expect(JSON.stringify(prompts.get("child-model")?.[1])).toContain(
        "needs a person",
      );
    },
  );

  it("never lets a client's own Session be written by a parent Agent", async () => {
    await seedParent("a2a");
    await expect(
      startTurn({
        scope: workspaceScopeForA2a({
          endpointId: "ep-1",
          tokenId: "tok-1",
          tokenName: "Hermes",
          workspaceId: WORKSPACE,
          organizationId: ORG,
          ownerUserId: OWNER,
        }),
        agentSessionId: SESSION,
        request: {
          trigger: "submit",
          agentId: PARENT,
          message: message("intruder"),
          parentId: null,
        },
        includeMemories: false,
        origin: "http://backend",
        caller: "parent",
      }),
    ).rejects.toThrow("belongs to an A2A client");
  });
});

type WaitingKind = "trigger" | "a2a";
const WAITING: WaitingKind[] = ["trigger", "a2a"];

const seedRoot = async (kind: WaitingKind, memories = false) => {
  await seedParent(kind, memories);
  await pg.exec(`
    DELETE FROM "agent_session" WHERE "id" = '${SESSION}';
    DELETE FROM "trigger_run";
  `);
};

const runParent = async (kind: WaitingKind) => {
  if (kind === "trigger") {
    const [trigger] = await holder.db!.select().from(triggerTable);
    await fireTrigger(trigger, { kind: "cron" });
  } else {
    const response = await startTurn({
      scope: workspaceScopeForA2a({
        endpointId: "ep-1",
        tokenId: "tok-1",
        tokenName: "Hermes",
        workspaceId: WORKSPACE,
        organizationId: ORG,
        ownerUserId: OWNER,
      }),
      agentSessionId: SESSION,
      request: {
        trigger: "submit",
        agentId: PARENT,
        message: message("u-1"),
        parentId: null,
      },
      includeMemories: false,
      origin: "http://backend",
      caller: "a2a",
      newAgentSession: {
        agentId: PARENT,
        a2aTokenId: "tok-1",
        a2aClientName: "Hermes",
        a2aEndpointId: "ep-1",
      },
    });
    void response.body?.cancel();
  }
  expect(await runRegistry.whenIdle(10_000)).toBe(true);
};

const sessionRows = async () =>
  (
    await pg.query<{
      id: string;
      status: string;
      parent_agent_session_id: string | null;
    }>(
      `SELECT "id", "status", "parent_agent_session_id" FROM "agent_session"
       WHERE "id" <> 'earlier' ORDER BY "created_at"`,
    )
  ).rows;

const parentSession = async () => {
  const parent = (await sessionRows()).find(
    (session) => session.parent_agent_session_id === null,
  );
  if (!parent) throw new Error("No parent Session");
  return parent;
};

const cancelParent = async () => {
  expect(runRegistry.cancel((await parentSession()).id)).toBe(true);
};

const retryLater = () =>
  Promise.reject(
    new APICallError({
      message: "overloaded",
      url: "https://example.com",
      requestBodyValues: {},
      statusCode: 503,
      isRetryable: false,
    }),
  );

const usageOf = (model: string, modelCalls: number) => ({
  providerId: "p1",
  model,
  inputTokens: 10 * modelCalls,
  outputTokens: 4 * modelCalls,
});

describe.each(WAITING)("a task a %s parent waits for", (kind) => {
  beforeEach(() => seedRoot(kind));

  it("holds the parent until it ends, then the parent uses its answer", async () => {
    const release = Promise.withResolvers<string>();
    const working = Promise.withResolvers<void>();
    toolSet.work = () => {
      working.resolve();
      return release.promise;
    };
    parentDelegates();
    modelRuns(
      "child-model",
      () => calls("work", "w-1"),
      () => says("Found it."),
    );

    const running = runParent(kind);
    await working.promise;
    const parentId = (await parentSession()).id;
    expect((await child()).status).toBe("running");
    expect((await parentSession()).status).toBe("running");
    const listed = await app.request(
      `${BASE}?parentAgentSessionId=${parentId}`,
    );
    expect(await listed.json()).toMatchObject({
      results: [
        {
          requests: [{ toolCallId: "call-1", status: "running", task: "Look" }],
        },
      ],
    });
    expect(prompts.get("parent-model")).toHaveLength(1);
    release.resolve("worked");
    await running;

    const { id, status } = await child();
    expect(status).toBe("succeeded");
    const parent = await parentSession();
    expect(parent.status).toBe("succeeded");
    expect(JSON.stringify(prompts.get("parent-model")?.[1])).toContain(
      "Found it.",
    );
    const reply = await replyOf(parent.id);
    expect(reply?.metadata?.delegatedSessions).toEqual({ "call-1": id });
    expect(
      reply?.parts.find((part) => part.type === `tool-${DELEGATE_TOOL_NAME}`),
    ).toMatchObject({
      state: "output-available",
      output: { entries: [], text: "Found it." },
    });
    expect(toolSet.closes).toBe(1);
    const { rows } = await pg.query(`SELECT "id" FROM "agent_session_inbox"`);
    expect(rows).toEqual([]);
  });

  it("is not described to the parent as work that runs in the background", async () => {
    parentDelegates();
    modelRuns("child-model", () => says("Found it."));
    await runParent(kind);
    expect(systemOf("parent-model")).toContain("Child");
    expect(systemOf("parent-model")).not.toContain(
      "Each delegation returns at once",
    );

    await pg.exec(`DELETE FROM "agent_session" WHERE "id" <> 'earlier'`);
    prompts.clear();
    parentDelegates();
    modelRuns("child-model", () => says("Found it."));
    await submit();
    await taskResult();
    expect(systemOf("parent-model")).toContain(
      "Each delegation returns at once",
    );
  });

  it.each(["before it asks to start", "before its claim"])(
    "never exists when the parent is cancelled %s",
    async (moment) => {
      parentDelegates();
      modelRuns("child-model", () => says("Never."));
      const cancel = () => {
        const [parent] = runRegistry.heldRuns();
        expect(runRegistry.cancel(parent.runId)).toBe(true);
      };
      const onCancel = runRegistry.onCancel.bind(runRegistry);
      let listens = 0;
      const spy = vi
        .spyOn(runRegistry, "onCancel")
        .mockImplementation((...args) => {
          const stop = onCancel(...args);
          listens += 1;
          // why: an A2A parent listens for its own cancel first
          if (
            moment === "before its claim" &&
            listens === (kind === "a2a" ? 2 : 1)
          ) {
            cancel();
          }
          return stop;
        });
      if (moment === "before it asks to start") authorised.then = cancel;
      try {
        await runParent(kind);
      } finally {
        spy.mockRestore();
      }

      expect(await sessionRows()).toMatchObject([
        { status: "cancelled", parent_agent_session_id: null },
      ]);
      expect(prompts.get("child-model")).toBeUndefined();
    },
  );

  it.each(["during its claim", "while its Tools load", "while it works"])(
    "ends as cancelled when the parent is cancelled %s",
    async (moment) => {
      parentDelegates();
      modelRuns("child-model", () => saysThenCalls("Halfway.", "w-1"));
      // eslint-disable-next-line @typescript-eslint/unbound-method -- called with its own sink below
      const { onStart } = AgentSessionSink.prototype;
      let claims = 0;
      const spy = vi
        .spyOn(AgentSessionSink.prototype, "onStart")
        .mockImplementation(function (
          this: typeof AgentSessionSink.prototype,
          ctx,
        ) {
          const claim = onStart.call(this, ctx);
          claims += 1;
          if (moment === "during its claim" && claims === 2) {
            const [parent] = runRegistry.heldRuns();
            expect(runRegistry.cancel(parent.runId)).toBe(true);
          }
          return claim;
        });
      if (moment === "while its Tools load") toolSet.load = cancelParent;
      toolSet.work = async (signal) => {
        const stopped = abortedOnly(signal);
        await cancelParent();
        return stopped;
      };
      try {
        await runParent(kind);
      } finally {
        spy.mockRestore();
      }

      expect((await parentSession()).status).toBe("cancelled");
      const { id, status } = await child();
      expect(status).toBe("cancelled");
      expect(prompts.get("child-model")?.length ?? 0).toBe(
        moment === "while it works" ? 1 : 0,
      );
      if (moment === "while it works") {
        expect(JSON.stringify((await replyOf(id))?.parts)).toContain(
          "Halfway.",
        );
      }
      expect(toolSet.closes).toBe(toolSet.loads);
    },
  );

  it("leaves the parent running when the User stops it alone", async () => {
    parentDelegates();
    modelRuns("child-model", () => saysThenCalls("Halfway.", "w-1"));
    toolSet.work = async (signal) => {
      const stopped = abortedOnly(signal);
      const stop = await app.request(`${BASE}/${(await child()).id}/cancel`, {
        method: "POST",
      });
      expect(stop.status).toBe(200);
      return stopped;
    };
    await runParent(kind);

    expect((await child()).status).toBe("cancelled");
    expect((await parentSession()).status).toBe("succeeded");
    const answered = JSON.stringify(prompts.get("parent-model")?.[1]);
    expect(answered).toContain("Halfway.");
    expect(answered).toContain("the user stopped this task before it finished");
  });

  it.each(["succeeds", "fails", "is cancelled with the parent"])(
    "adds its Token usage to the parent's once when it %s",
    async (how) => {
      parentDelegates();
      modelRuns(
        "child-model",
        () => calls("work", "w-1"),
        () =>
          how === "fails"
            ? Promise.reject(new Error("Child model failed"))
            : says("Found it."),
      );
      if (how === "is cancelled with the parent") {
        modelRuns(
          "child-model",
          () => calls("work", "w-1"),
          async ({ abortSignal }) => {
            const stopped = abortedOnly(abortSignal);
            await cancelParent();
            return stopped;
          },
        );
      }
      const ends = vi.spyOn(AgentSessionSink.prototype, "onFinish");
      await runParent(kind);
      const parentId = (await parentSession()).id;
      const parentEnd = ends.mock.calls.find(
        ([{ runId }]) => runId === parentId,
      );
      ends.mockRestore();

      const childCalls = how === "succeeds" ? 2 : 1;
      // why: a step cut off before it ends reports no usage, the parent's first one included
      const parentCalls = how === "is cancelled with the parent" ? 0 : 2;
      expect(parentEnd?.[0].stats.usageByModel).toEqual([
        ...(parentCalls ? [usageOf("parent-model", parentCalls)] : []),
        usageOf("child-model", childCalls),
      ]);
    },
  );

  it("adds each of two parallel tasks' Token usage, and keeps their Sessions apart", async () => {
    modelRuns(
      "parent-model",
      () =>
        stream(
          ["one", "two"].flatMap((task) =>
            called(DELEGATE_TOOL_NAME, `call-${task}`, {
              subAgent: "Child",
              task: `Task ${task}`,
            }),
          ),
          "tool-calls",
        ),
      () => says("Both done."),
    );
    modelRuns(
      "child-model",
      () => says("Answer."),
      () => says("Answer."),
    );
    await runParent(kind);

    const parent = await parentSession();
    const children = (await sessionRows()).filter(({ id }) => id !== parent.id);
    expect(children.map(({ status }) => status)).toEqual([
      "succeeded",
      "succeeded",
    ]);
    const { rows } = await pg.query<{ session: string; text: string }>(
      `SELECT "agent_session_id" AS "session", "parts"->0->>'text' AS "text"
       FROM "agent_session_message" WHERE "role" = 'user' AND "agent_session_id" <> $1`,
      [parent.id],
    );
    const taskOf = new Map(rows.map(({ session, text }) => [text, session]));
    const reply = await replyOf(parent.id);
    expect(reply?.metadata?.delegatedSessions).toEqual({
      "call-one": taskOf.get("Task one"),
      "call-two": taskOf.get("Task two"),
    });
    expect(taskOf.size).toBe(2);
    expect(reply?.metadata?.tokenUsage).toMatchObject({
      inputTokens: 40,
      outputTokens: 16,
    });
  });

  it("keeps working when the User stops the task beside it", async () => {
    modelRuns(
      "parent-model",
      () =>
        stream(
          ["one", "two"].flatMap((task) =>
            called(DELEGATE_TOOL_NAME, `call-${task}`, {
              subAgent: "Child",
              task: `Task ${task}`,
            }),
          ),
          "tool-calls",
        ),
      () => says("One is done."),
    );
    const bothWork = Promise.withResolvers<void>();
    const release = Promise.withResolvers<string>();
    let working = 0;
    toolSet.work = (signal) => {
      working += 1;
      if (working === 2) bothWork.resolve();
      return Promise.race([release.promise, abortedOnly(signal)]);
    };
    const step = (options: LanguageModelV3CallOptions) =>
      JSON.stringify(options.prompt).includes('"role":"tool"')
        ? says("Finished.")
        : calls("work", "w-1");
    modelRuns("child-model", step, step, step);

    const running = runParent(kind);
    await bothWork.promise;
    const parent = await parentSession();
    const [stopped, other] = (await sessionRows()).filter(
      ({ id }) => id !== parent.id,
    );
    expect(runRegistry.cancel(stopped.id)).toBe(true);
    await vi.waitFor(async () =>
      expect(
        (await sessionRows()).find(({ id }) => id === stopped.id)?.status,
      ).toBe("cancelled"),
    );
    release.resolve("worked");
    await running;

    const status = new Map(
      (await sessionRows()).map((row) => [row.id, row.status]),
    );
    expect(status.get(other.id)).toBe("succeeded");
    expect(status.get(parent.id)).toBe("succeeded");
  });

  it("uses its Fallback model only under a Trigger", async () => {
    await pg.exec(
      `UPDATE "agent" SET "fallback_provider_id" = 'p1', "fallback_model_id" = 'parent-model' WHERE "id" = '${CHILD}'`,
    );
    modelRuns("child-model", retryLater);
    modelRuns(
      "parent-model",
      () => delegates(),
      // why: under a Trigger this call is the Sub-Agent's Fallback, otherwise the parent's own
      () => says("Second answer."),
      () => says("Third answer."),
    );
    try {
      await runParent(kind);
    } finally {
      await pg.exec(
        `UPDATE "agent" SET "fallback_provider_id" = NULL, "fallback_model_id" = NULL`,
      );
    }

    const { id, status } = await child();
    expect((await parentSession()).status).toBe("succeeded");
    if (kind === "trigger") {
      expect(status).toBe("succeeded");
      expect(JSON.stringify((await replyOf(id))?.parts)).toContain(
        "Second answer.",
      );
      expect(prompts.get("parent-model")).toHaveLength(3);
    } else {
      expect(status).toBe("failed");
      expect(prompts.get("parent-model")).toHaveLength(2);
    }
  });

  it("runs under its parent's timeouts", async () => {
    vi.stubEnv(
      kind === "trigger"
        ? "TRIGGER_PER_RUN_TIMEOUT_MS"
        : "CHAT_PER_RUN_TIMEOUT_MS",
      "1234567",
    );
    const register = vi.spyOn(runRegistry, "register");
    parentDelegates();
    modelRuns("child-model", () => says("Found it."));
    await runParent(kind);

    const { id } = await child();
    const call = register.mock.calls.find(([runId]) => runId === id);
    register.mockRestore();
    expect(call?.[1]).toMatchObject({ perRunTimeoutMs: 1_234_567 });
  });

  it("may work for longer than the parent's step timeout", async () => {
    vi.stubEnv(
      kind === "trigger"
        ? "TRIGGER_PER_STEP_TIMEOUT_MS"
        : "CHAT_PER_STEP_TIMEOUT_MS",
      "300",
    );
    toolSet.work = () =>
      new Promise((resolve) => setTimeout(() => resolve("worked"), 900));
    parentDelegates();
    modelRuns(
      "child-model",
      () => calls("work", "w-1"),
      () => says("Found it."),
    );
    await runParent(kind);

    expect((await child()).status).toBe("succeeded");
    expect((await parentSession()).status).toBe("succeeded");
  });
});

describe("a task a Trigger run waits for", () => {
  it("keeps what its Fallback model wrote when it is stopped", async () => {
    await seedRoot("trigger");
    await pg.exec(
      `UPDATE "agent" SET "fallback_provider_id" = 'p1', "fallback_model_id" = 'parent-model' WHERE "id" = '${CHILD}'`,
    );
    modelRuns("child-model", retryLater);
    modelRuns(
      "parent-model",
      () => delegates(),
      () => saysThenCalls("Fallback work.", "w-1"),
      () => says("It was stopped."),
    );
    toolSet.work = async (signal) => {
      const stopped = abortedOnly(signal);
      runRegistry.cancel((await child()).id);
      return stopped;
    };
    try {
      await runParent("trigger");
    } finally {
      await pg.exec(
        `UPDATE "agent" SET "fallback_provider_id" = NULL, "fallback_model_id" = NULL`,
      );
    }

    expect(
      JSON.stringify((await replyOf((await child()).id))?.parts),
    ).toContain("Fallback work.");
    expect(JSON.stringify(prompts.get("parent-model")?.[2])).toContain(
      "Fallback work.",
    );
  });

  it("nests its Run events beneath the delegation, for each parallel task", async () => {
    await seedRoot("trigger");
    modelRuns(
      "parent-model",
      () =>
        stream(
          ["one", "two"].flatMap((task) =>
            called(DELEGATE_TOOL_NAME, `call-${task}`, {
              subAgent: "Child",
              task: `Task ${task}`,
            }),
          ),
          "tool-calls",
        ),
      () => says("Both done."),
    );
    const worksThenAnswers = (options: LanguageModelV3CallOptions) =>
      JSON.stringify(options.prompt).includes('"role":"tool"')
        ? says("Secret answer.")
        : calls("work", "w-1");
    modelRuns(
      "child-model",
      ...Array.from({ length: 4 }, () => worksThenAnswers),
    );
    await runParent("trigger");

    const { rows } = await pg.query<{
      id: string;
      parent_event_id: string | null;
      type: string;
      tool_name: string | null;
      status: string;
      started_at: number;
    }>(`SELECT * FROM "trigger_run_event" ORDER BY "seq"`);
    const tasks = rows.filter(({ type }) => type === "delegate");
    expect(tasks).toMatchObject([
      { tool_name: "Child", status: "completed", parent_event_id: null },
      { tool_name: "Child", status: "completed", parent_event_id: null },
    ]);
    for (const task of tasks) {
      const nested = rows.filter((row) => row.parent_event_id === task.id);
      expect(
        nested.map((row) => [row.type, row.tool_name, row.status]),
      ).toEqual([
        ["tool-input", "work", "completed"],
        ["tool-call", "work", "completed"],
        ["text", null, "completed"],
      ]);
    }
    expect(rows.filter((row) => row.parent_event_id === null)).toHaveLength(5);
    expect(JSON.stringify(rows)).not.toMatch(/Secret|Task one/);
  });

  it("gives the run's stats a breakdown by model that includes the task's", async () => {
    await seedRoot("trigger");
    parentDelegates();
    modelRuns("child-model", () => says("Found it."));
    await runParent("trigger");

    const { rows } = await pg.query<{ stats: RunStats }>(
      `SELECT "stats" FROM "trigger_run"`,
    );
    expect(rows[0].stats).toMatchObject({
      inputTokens: 30,
      outputTokens: 12,
      usageByModel: [usageOf("parent-model", 2), usageOf("child-model", 1)],
    });
  });

  it("gives a Notification the Trigger run as its source", async () => {
    await seedRoot("trigger");
    parentDelegates();
    modelRuns(
      "child-model",
      () => calls("createNotification", "n-1", { body: "Heads up" }),
      () => says("Sent."),
    );
    await runParent("trigger");

    const { rows } = await pg.query(
      `SELECT n."agent_id", n."source_agent_session_id", n."source_trigger_run_id" = r."id" AS "from_run"
       FROM "notification" n, "trigger_run" r`,
    );
    expect(rows).toEqual([
      { agent_id: CHILD, source_agent_session_id: null, from_run: true },
    ]);
  });
});

describe("a task an A2A Session waits for", () => {
  it.each([true, false])(
    "searches the web only when the endpoint may: %s",
    async (search) => {
      await seedRoot("a2a");
      await pg.exec(`UPDATE "a2a_endpoint" SET "search" = ${search}`);
      parentDelegates();
      modelRuns("child-model", () => says("Found it."));
      await runParent("a2a");

      expect(offered.get("child-model")?.includes("web_search")).toBe(search);
    },
  );

  it.each([true, false])(
    "sees User facts only when the endpoint uses Memory: %s",
    async (memories) => {
      await memoryOn();
      await seedRoot("a2a", memories);
      parentDelegates();
      modelRuns("child-model", () => says("Found it."));
      await runParent("a2a");

      expect(systemOf("child-model").includes(FACT)).toBe(memories);
    },
  );
});

describe("what the delegation Tool hands back when its parent waits", () => {
  beforeEach(() => seedParent("a2a"));

  const begin = (signal?: AbortSignal, budget?: number) => {
    const usage = new Map<string, RunStats>();
    const sessions = new Map<string, string>();
    const tool = createDelegateTool(
      [{ id: CHILD, name: "Child" }],
      delegationFrom({
        parentAgentSessionId: SESSION,
        ownerId: OWNER,
        waits: true,
      }),
      {
        setDelegateUsage: (runId, stats) => usage.set(runId, stats),
        setDelegatedSession: (toolCallId, id) => sessions.set(toolCallId, id),
      },
      undefined,
      budget,
    );
    const activity = tool.execute(
      { subAgent: "Child", task: "Look" },
      {
        toolCallId: "call-1",
        messages: [],
        context: {},
        abortSignal: signal,
      },
    ) as AsyncGenerator<SubAgentActivity>;
    return { tool, activity, usage, sessions };
  };

  const waitFor = async (signal?: AbortSignal, budget?: number) => {
    const { tool, activity, ...recorded } = begin(signal, budget);
    const yielded: SubAgentActivity[] = [];
    let error = "";
    try {
      for await (const value of activity) yielded.push(value);
    } catch (thrown) {
      error = (thrown as Error).message;
    }
    // why: nothing is yielded when no Session was started
    if (error)
      return { yielded, error, ...recorded, output: undefined, told: "" };
    const { agentSessionId, ...output } = yielded.at(-1)!;
    const { value } = tool.toModelOutput!({
      toolCallId: "call-1",
      input: { subAgent: "Child", task: "Look" },
      output: { ...output, agentSessionId },
    }) as { value: string };
    const line = delegatedSessionLine((await child()).id);
    expect(value).toContain(line);
    const told = value.replace(line, "").replace("\n\n\n\n", "\n\n").trim();
    return { yielded, error, output, told, ...recorded };
  };

  it("shows only what the task does now, then its answer", async () => {
    modelRuns(
      "child-model",
      () => saysThenCalls("  Looking for the file.\n", "w-1"),
      () =>
        stream(
          [
            { type: "reasoning-start", id: "r" },
            { type: "reasoning-delta", id: "r", delta: "hmm" },
            { type: "reasoning-end", id: "r" },
            { type: "text-start", id: "t2" },
            { type: "text-delta", id: "t2", delta: "It has " },
            { type: "text-delta", id: "t2", delta: "42 " },
            { type: "text-delta", id: "t2", delta: "rows." },
            { type: "text-end", id: "t2" },
          ],
          "stop",
        ),
    );
    const { yielded, output, told } = await waitFor();

    expect(yielded.every(({ entries }) => entries.length <= 1)).toBe(true);
    const shown = yielded.flatMap(({ entries }) => entries);
    expect(shown).toEqual([
      { type: "generating", status: "running" },
      {
        type: "generating",
        status: "completed",
        text: "Looking for the file.",
      },
      { type: "tool-call", toolName: "work", status: "running" },
      { type: "tool-call", toolName: "work", status: "completed" },
      { type: "thinking", status: "running" },
      { type: "thinking", status: "completed" },
      { type: "generating", status: "running" },
      { type: "generating", status: "completed", text: "It has 42 rows." },
    ]);
    expect(output).toEqual({ entries: [], text: "It has 42 rows." });
    expect(told).toBe("It has 42 rows.");
  });

  it("shows a Tool call that fails, and carries on", async () => {
    toolSet.work = () => Promise.reject(new Error("Connection refused"));
    modelRuns(
      "child-model",
      () => calls("work", "w-1"),
      () => says("It is down."),
    );
    const { yielded, told } = await waitFor();

    expect(yielded.flatMap(({ entries }) => entries)).toContainEqual({
      type: "tool-call",
      toolName: "work",
      status: "error",
      error: "Connection refused",
    });
    expect(told).toBe("It is down.");
  });

  it("answers with the last text it wrote when its last step wrote none", async () => {
    modelRuns(
      "child-model",
      () => saysThenCalls("Here are the boards.", "w-1"),
      () => stream([], "stop"),
    );
    expect((await waitFor()).told).toBe("Here are the boards.");
  });

  it("answers with its last Tool result when it wrote no text", async () => {
    toolSet.work = () => Promise.resolve("Board One");
    modelRuns(
      "child-model",
      () => calls("work", "w-1"),
      () => stream([], "stop"),
    );
    const { told } = await waitFor();
    expect(told).toContain("work");
    expect(told).toContain("Board One");
  });

  it("joins the text blocks of its last step with blank lines", async () => {
    modelRuns("child-model", () =>
      stream([...written("First.", "a"), ...written("Second.", "b")], "stop"),
    );
    expect((await waitFor()).told).toBe("First.\n\nSecond.");
  });

  it("says when the answer was cut short at the Output ceiling", async () => {
    modelRuns("child-model", () => stream(written("The three are"), "length"));
    const { output, told } = await waitFor();
    expect(output).toEqual({
      entries: [],
      text: "The three are",
      truncatedByTokenLimit: true,
    });
    expect(told).toBe(`The three are\n\n${SUB_AGENT_TRUNCATION_NOTE}`);
    expect((await child()).status).toBe("succeeded");
    expect((await replyOf((await child()).id))?.metadata).toMatchObject({
      truncatedByTokenLimit: true,
    });
  });

  it("says when it stopped at its Step ceiling, with all it wrote", async () => {
    await pg.exec(`UPDATE "agent" SET "max_steps" = 2 WHERE "id" = '${CHILD}'`);
    modelRuns(
      "child-model",
      () => saysThenCalls("Found A.", "w-1"),
      () => saysThenCalls("Checking B.", "w-2"),
    );
    try {
      const { output, told } = await waitFor();
      expect(output).toEqual({
        entries: [],
        text: "Found A.\n\nChecking B.",
        stoppedAtStepLimit: true,
      });
      expect(told).toContain(SUB_AGENT_STEP_LIMIT_NOTE);
    } finally {
      await pg.exec(`UPDATE "agent" SET "max_steps" = NULL`);
    }
  });

  it.each(["", "Halfway."])(
    "says when the User stopped it, after it wrote %j",
    async (text) => {
      modelRuns("child-model", () =>
        text ? saysThenCalls(text, "w-1") : calls("work", "w-1"),
      );
      toolSet.work = async (signal) => {
        const stopped = abortedOnly(signal);
        expect(runRegistry.cancel((await child()).id)).toBe(true);
        return stopped;
      };
      const { error, output, told } = await waitFor();
      expect(error).toBe("");
      expect(output).toEqual({
        entries: [],
        ...(text ? { text } : {}),
        stoppedByUser: true,
      });
      expect(told).toBe(
        text ? `${text}\n\n${SUB_AGENT_STOPPED_NOTE}` : SUB_AGENT_STOPPED_NOTE,
      );
    },
  );

  it("fails with the reason and everything it had written", async () => {
    modelRuns(
      "child-model",
      () => saysThenCalls("Found the board.", "w-1"),
      () =>
        stream(
          [
            ...written("Found 3 cards."),
            { type: "error", error: new Error("upstream reset") },
          ],
          "length",
        ),
    );
    const { output, told, sessions } = await waitFor();
    expect(output?.failed).toBe(true);
    expect(told).toBe(
      'Sub-agent "Child" did not complete: upstream reset\n\nPartial output before the failure:\nFound the board.\n\nFound 3 cards.',
    );
    const { id, status } = await child();
    expect(status).toBe("failed");
    expect(sessions).toEqual(new Map([["call-1", id]]));
  });

  it("shortens a failure to the parent model's budget", async () => {
    modelRuns("child-model", () =>
      stream(
        [
          ...written(`${"x".repeat(400)}THE_END`),
          { type: "error", error: new Error("upstream reset") },
        ],
        "stop",
      ),
    );
    const { told } = await waitFor(undefined, 300);
    expect(told.length).toBeLessThanOrEqual(300);
    expect(told).toContain("[truncated: Sub-Agent result;");
    expect(told).not.toContain("THE_END");
  });

  it("fails when its Tools can't be loaded, and closes them", async () => {
    toolSet.load = () => Promise.reject(new Error("MCP handshake failed"));
    modelRuns("child-model", () => says("Never."));
    const { output, told, sessions } = await waitFor();
    expect(output?.failed).toBe(true);
    expect(told).toBe(
      'Sub-agent "Child" did not complete: MCP handshake failed',
    );
    expect(sessions.get("call-1")).toBe((await child()).id);
    expect((await child()).status).toBe("failed");
    expect(toolSet.closes).toBe(1);
  });

  it("fails naming the timeout that ended it, with what it had written", async () => {
    vi.stubEnv("CHAT_PER_RUN_TIMEOUT_MS", "700");
    modelRuns("child-model", () => saysThenCalls("Halfway.", "w-1"));
    toolSet.work = (signal) => abortedOnly(signal);
    const { told } = await waitFor();
    expect(told).toMatch(
      /^Sub-agent "Child" did not complete: Stopped before finishing: .*per-run timeout of 700ms/,
    );
    expect(told).toContain("Halfway.");
    expect(told).not.toContain((await child()).id);
    expect((await child()).status).toBe("failed");
  });

  it("fails when the backend is shutting down, instead of blaming the User", async () => {
    modelRuns("child-model", () => saysThenCalls("Halfway.", "w-1"));
    toolSet.work = async (signal) => {
      const stopped = abortedOnly(signal);
      const { id } = await child();
      const stopping = vi
        .spyOn(runRegistry, "stopping", "get")
        .mockReturnValue(true);
      runRegistry.cancel(id);
      stopping.mockRestore();
      return stopped;
    };
    const { told } = await waitFor();
    expect(told).toContain("Stopped before finishing");
    expect(told).not.toContain("user stopped");
    expect(told).not.toContain((await child()).id);
  });

  it("links to the task's Session while its Tools still load", async () => {
    const connected = Promise.withResolvers<void>();
    toolSet.load = () => connected.promise;
    modelRuns("child-model", () => says("Found it."));
    const { activity, sessions } = begin();

    expect((await activity.next()).value).toEqual({ entries: [] });
    expect(sessions.get("call-1")).toBe((await child()).id);
    expect(prompts.get("child-model")).toBeUndefined();
    connected.resolve();
    for await (const _ of activity) void _;
    expect((await child()).status).toBe("succeeded");
  });

  it("starts nothing for a parent that was already cancelled", async () => {
    modelRuns("child-model", () => says("Never."));
    const { error } = await waitFor(AbortSignal.abort(new Error("Run ended")));
    expect(error).toBe("Run ended");
    expect((await sessionRows()).map(({ id }) => id)).toEqual([SESSION]);
  });

  it.each(["while it works", "while it starts"])(
    "cancels the task when the parent drops the Tool call %s",
    async (moment) => {
      modelRuns("child-model", () => saysThenCalls("Halfway.", "w-1"));
      toolSet.work = (signal) => abortedOnly(signal);
      const { activity } = begin();
      const first = activity.next();
      if (moment === "while it works") {
        await first;
        for (;;) {
          const { value } = (await activity.next()) as {
            value: SubAgentActivity;
          };
          if (value.entries[0]?.type === "tool-call") break;
        }
      }
      await activity.return(undefined);

      expect((await child()).status).toBe("cancelled");
      expect(runRegistry.heldRuns()).toEqual([]);
      if (moment === "while it works") {
        expect(
          JSON.stringify((await replyOf((await child()).id))?.parts),
        ).toContain("Halfway.");
      }
    },
  );
});

describe.each(["user", ...WAITING] as const)(
  "a Transcript summary of a Session delegated in a %s chain",
  (chain) => {
    const TURN = USAGE.inputTokens.total + USAGE.outputTokens.total;
    const AT_THRESHOLD = Math.floor(TURN / 0.8);
    const AT_BACKSTOP = TURN;

    const setContextWindow = (contextWindow?: number) =>
      pg.query(
        `UPDATE "provider" SET "modelIds" = $1::jsonb WHERE "id" = 'p1'`,
        [
          JSON.stringify(
            ["parent-model", "child-model"].map((id) => ({
              id,
              passthroughFileTypes: [],
              ...(contextWindow === undefined ? {} : { contextWindow }),
            })),
          ),
        ],
      );

    let parentId: string;
    let taskId: string;

    const summaries = async () =>
      (
        await pg.query<{
          id: string;
          agent_session_id: string;
          covered_ids: string[];
          text: string;
          stats: Record<string, unknown>;
        }>(`SELECT * FROM "agent_session_summary" ORDER BY "created_at"`)
      ).rows;

    let delegation: Delegation;

    const start = async (text: string) => {
      const { ended } = await delegation.start({
        agentId: CHILD,
        text,
        toolCallId: text,
        continues: taskId,
      });
      return ended;
    };

    const taskTurn = async (turn: number) => {
      modelRuns("child-model", () => says(`Answer ${turn}.`));
      const ending = await start(`Task ${turn}`);
      expect(ending.status).toBe("succeeded");
      return ending;
    };

    const lastPrompt = () => JSON.stringify(prompts.get("child-model")?.at(-1));

    beforeEach(async () => {
      if (chain !== "user") await seedRoot(chain);
      parentDelegates("Task 1");
      modelRuns("child-model", () => says("Answer 1."));
      if (chain === "user") {
        await submit();
        await taskResult();
        parentId = SESSION;
      } else {
        await runParent(chain);
        parentId = (await parentSession()).id;
      }
      taskId = (await child()).id;
      delegation = delegationFrom({
        parentAgentSessionId: parentId,
        ownerId: OWNER,
        waits: chain !== "user",
      });
      for (const turn of [2, 3, 4]) await taskTurn(turn);
    });

    afterEach(() => setContextWindow());

    it("is left by a Turn that ends over the threshold, and the next Turn reads it", async () => {
      await setContextWindow(AT_THRESHOLD);
      const written = Promise.withResolvers<string>();
      summariser.write = () => written.promise;
      const before = await parentUsage();

      const ending = await taskTurn(5);
      // why: the parent is told the end while the summary is still being written
      expect(await summaries()).toEqual([]);
      written.resolve("What was found.");
      await vi.waitFor(async () => expect(await summaries()).toHaveLength(1));

      const [summary] = await summaries();
      expect(summary).toMatchObject({
        agent_session_id: taskId,
        text: "What was found.",
        stats: { modelId: "child-model", inputTokens: 120, outputTokens: 40 },
      });
      expect(summary.covered_ids).toHaveLength(2);
      expect(ending.stats.usageByModel).toEqual([usageOf("child-model", 1)]);
      expect(await parentUsage()).toEqual(before);

      await setContextWindow();
      await taskTurn(6);
      expect(lastPrompt()).toContain(SUMMARY_PART_LABEL);
      expect(lastPrompt()).toContain("What was found.");
      expect(lastPrompt()).not.toContain("Answer 1.");
      expect(lastPrompt()).toContain("Answer 2.");
    });

    it("is taken before a Turn that starts over the backstop, which then completes", async () => {
      await taskTurn(5);
      await setContextWindow(AT_BACKSTOP);
      summariser.write = () => Promise.resolve("What was found.");
      // why: the Turn's own end is over the threshold too, so only its first summary is looked at
      const ending = await taskTurn(6);

      const [summary] = await summaries();
      expect(summary.covered_ids).toHaveLength(2);
      expect(summariser.prompts[0]).toContain("Answer 1.");
      expect(lastPrompt()).toContain("What was found.");
      expect(lastPrompt()).not.toContain("Answer 1.");
      expect((await latestReply())?.metadata).toMatchObject({
        summaryId: summary.id,
      });
      expect(ending.stats.usageByModel).toEqual([usageOf("child-model", 1)]);
    });

    it("leaves the full Transcript to the parent's Tool that reads the task", async () => {
      await setContextWindow(AT_THRESHOLD);
      summariser.write = () => Promise.resolve("What was found.");
      await taskTurn(5);
      await vi.waitFor(async () => expect(await summaries()).toHaveLength(1));

      const { readDelegatedTask } = createDelegatedTaskTools({
        orgId: ORG,
        workspaceId: WORKSPACE,
        agentId: PARENT,
        sessionId: parentId,
        textBudgetChars: 100_000,
      });
      const read = JSON.stringify(
        await readDelegatedTask.execute(
          { agentSessionId: taskId },
          { toolCallId: "read-1", messages: [], context: {} },
        ),
      );
      for (const turn of [1, 2, 3, 4, 5]) {
        expect(read).toContain(`Task ${turn}`);
        expect(read).toContain(`Answer ${turn}.`);
      }
      expect(read).not.toContain("What was found.");
    });

    it("that fails leaves the Turn to complete with the full history", async () => {
      await taskTurn(5);
      await setContextWindow(AT_BACKSTOP);
      await taskTurn(6);

      expect(summariser.prompts.length).toBeGreaterThan(0);
      expect(await summaries()).toEqual([]);
      expect(lastPrompt()).toContain("Answer 1.");
      expect(lastPrompt()).not.toContain(SUMMARY_PART_LABEL);
    });

    it.each(["is cancelled", "reaches the chain's run timeout"])(
      "stops when the Turn waiting for it %s",
      async (how) => {
        await taskTurn(5);
        await setContextWindow(AT_BACKSTOP);
        if (how !== "is cancelled") {
          vi.stubEnv(
            chain === "trigger"
              ? "TRIGGER_PER_RUN_TIMEOUT_MS"
              : "CHAT_PER_RUN_TIMEOUT_MS",
            "700",
          );
        }
        let stopped = false;
        summariser.write = async ({ abortSignal }) => {
          if (how === "is cancelled") {
            queueMicrotask(() => runRegistry.cancel(taskId));
          }
          return abortedOnly(abortSignal).finally(() => {
            stopped = true;
          });
        };
        modelRuns("child-model", () => says("Never."));
        prompts.delete("child-model");
        const ending = await start("Task 6");

        expect(ending.status).toBe(
          how === "is cancelled" ? "cancelled" : "failed",
        );
        expect(stopped).toBe(true);
        expect(prompts.get("child-model")).toBeUndefined();
        expect(await summaries()).toEqual([]);
      },
    );

    const latestReply = async () => {
      const { rows } = await pg.query<{ metadata: Record<string, unknown> }>(
        `SELECT m."metadata" FROM "agent_session_message" m
         JOIN "agent_session" s ON s."id" = m."agent_session_id" AND s."active_leaf_id" = m."id"
         WHERE s."id" = $1`,
        [taskId],
      );
      return rows.at(0);
    };

    const parentUsage = async () =>
      (await replyOf(parentId))?.metadata?.tokenUsage;
  },
);

describe("a parent Agent that continues an idle Sub-Agent", () => {
  const continues = (
    sessionId: string,
    task = "Which has parking?",
    { toolCallId = "call-2", subAgent = "Child" } = {},
  ) => calls(DELEGATE_TOOL_NAME, toolCallId, { subAgent, task, sessionId });

  const leafOf = async (sessionId: string) =>
    (
      await pg.query<{ active_leaf_id: string }>(
        `SELECT "active_leaf_id" FROM "agent_session" WHERE "id" = $1`,
        [sessionId],
      )
    ).rows[0].active_leaf_id;

  // why: the User's next message, from the end of the Active path unless told where to branch
  const parentTurn = async (
    id: string,
    steps: Step[],
    parentId?: string | null,
  ) => {
    modelRuns("parent-model", ...steps);
    prompts.delete("parent-model");
    const response = await startTurn({
      scope: ownerScope(),
      agentSessionId: SESSION,
      request: {
        trigger: "submit",
        message: message(id, id),
        parentId: parentId === undefined ? await leafOf(SESSION) : parentId,
      },
      includeMemories: true,
      origin: "http://backend",
      caller: "owner",
    });
    void response.body?.cancel();
    expect(await runRegistry.whenIdle(10_000)).toBe(true);
  };

  const firstTask = async (...childSteps: Step[]) => {
    parentDelegates("Find hotels");
    modelRuns(
      "child-model",
      ...(childSteps.length > 0 ? childSteps : [() => says("Ten hotels.")]),
    );
    await submit();
    expect(await runRegistry.whenIdle(10_000)).toBe(true);
    const { id } = await child();
    prompts.delete("child-model");
    return id;
  };

  const turnsOf = async (sessionId: string) =>
    (
      await pg.query<{
        id: string;
        status: string;
        parent_turn_id: string | null;
        parent_tool_call_id: string;
        causing_agent_ids: string[];
        originating_trigger_id: string | null;
      }>(
        `SELECT * FROM "agent_session_turn" WHERE "agent_session_id" = $1 ORDER BY "started_at"`,
        [sessionId],
      )
    ).rows;

  const results = async () =>
    (
      await pg.query<{ task_outcome: string; parts: { text: string }[] }>(
        `SELECT "task_outcome", "parts" FROM "agent_session_inbox"
         WHERE "agent_session_id" = '${SESSION}' ORDER BY "position"`,
      )
    ).rows.map((row) => ({
      outcome: row.task_outcome,
      text: row.parts[0]?.text,
    }));

  // why: what the parent's model is told about its last Tool call
  const told = () => {
    const tool = prompts
      .get("parent-model")
      ?.at(-1)
      ?.findLast(({ role }) => role === "tool");
    return JSON.stringify(tool?.content);
  };

  const refusedWith = async (
    sessionId: string,
    reason: string,
    steps: Step[] = [() => continues(sessionId), () => says("OK.")],
    parentId?: string | null,
  ) => {
    const before = (await turnsOf(sessionId)).length;
    await parentTurn(`u-refused-${Math.random()}`, steps, parentId);
    expect(told()).toContain(reason);
    expect(prompts.get("child-model")).toBeUndefined();
    expect(await turnsOf(sessionId)).toHaveLength(before);
  };

  it("adds to the same Session with its whole history, and gets each result", async () => {
    const id = await firstTask();
    modelRuns("child-model", () => says("Two have parking."));
    await parentTurn("u-2", [() => continues(id), () => says("Asked.")]);

    expect((await child()).id).toBe(id);
    const history = JSON.stringify(prompts.get("child-model")?.[0]);
    for (const text of ["Find hotels", "Ten hotels.", "Which has parking?"])
      expect(history).toContain(text);
    expect(await results()).toEqual([
      { outcome: "succeeded", text: "Ten hotels." },
      { outcome: "succeeded", text: "Two have parking." },
    ]);
    const turns = await turnsOf(id);
    expect(turns.map((turn) => turn.parent_tool_call_id)).toEqual([
      "call-1",
      "call-2",
    ]);
    expect(turns[0].parent_turn_id).not.toBe(turns[1].parent_turn_id);

    await parentTurn("u-3", [() => says("Thanks.")]);
    const given = JSON.stringify(prompts.get("parent-model")?.[0]);
    expect(given).toContain("Two have parking.");

    const listed = await app.request(`${BASE}?parentAgentSessionId=${SESSION}`);
    expect(await listed.json()).toMatchObject({
      results: [
        {
          id,
          requests: turns.map((turn) => ({
            turnId: turn.id,
            toolCallId: turn.parent_tool_call_id,
            status: "succeeded",
          })),
        },
      ],
    });
  });

  it("continues within the reply that started it, once the first task has ended", async () => {
    let id = "";
    modelRuns("child-model", () => says("Ten hotels."));
    modelRuns(
      "parent-model",
      () => delegates("Find hotels"),
      async () => {
        await vi.waitFor(async () => expect(await results()).toHaveLength(1), {
          timeout: 10_000,
        });
        await vi.waitFor(() => expect(runRegistry.heldRuns()).toHaveLength(1));
        id = (await child()).id;
        modelRuns("child-model", () => says("Two have parking."));
        return continues(id);
      },
      () => says("Asked both."),
    );
    await submit();
    expect(await runRegistry.whenIdle(10_000)).toBe(true);
    expect((await results()).map(({ text }) => text)).toEqual([
      "Ten hotels.",
      "Two have parking.",
    ]);
    expect(await turnsOf(id)).toHaveLength(2);
  });

  it("works after a restart cut its last Turn off, and runs under the asking Turn's loop chain", async () => {
    const id = await firstTask();
    const [turn] = await turnsOf(id);
    await pg.query(
      `UPDATE "agent_session" SET "status" = 'running', "run_claim" = $2,
         "run_heartbeat_at" = now() - interval '10 minutes' WHERE "id" = $1`,
      [id, turn.id],
    );
    await pg.query(
      `UPDATE "agent_session_turn" SET "status" = 'running', "ended_at" = NULL,
         "causing_agent_ids" = '["stale"]' WHERE "id" = $1`,
      [turn.id],
    );
    await pg.exec(`DELETE FROM "agent_session_inbox"`);

    let chain: readonly string[] = [];
    let trigger: string | undefined;
    toolSet.work = () => {
      chain = currentCausingAgents();
      trigger = currentOriginatingTrigger();
      return Promise.resolve("ok");
    };
    modelRuns(
      "child-model",
      () => calls("work", "w-1"),
      () => says("Two have parking."),
    );
    await parentTurn("u-2", [
      async () => {
        // why: the chain a Turn an event began is stored with, which only its record says
        await pg.exec(
          `UPDATE "agent_session_turn" SET "causing_agent_ids" = '["first-agent", "${PARENT}"]',
             "originating_trigger_id" = 'trigger-0'
           WHERE "agent_session_id" = '${SESSION}' AND "status" = 'running'`,
        );
        return continues(id);
      },
      () => says("Asked."),
    ]);

    expect(chain).toEqual(["first-agent", PARENT, CHILD]);
    expect(trigger).toBe("trigger-0");
    expect((await turnsOf(id))[1]).toMatchObject({
      causing_agent_ids: ["first-agent", PARENT, CHILD],
      originating_trigger_id: "trigger-0",
    });
    expect(JSON.stringify(prompts.get("child-model")?.[0])).toContain(
      "Ten hotels.",
    );
    expect(await results()).toMatchObject([
      { outcome: "failed" },
      { outcome: "succeeded", text: "Two have parking." },
    ]);
  });

  it("works after a failed Turn", async () => {
    const id = await firstTask(retryLater);
    expect(await results()).toMatchObject([{ outcome: "failed" }]);
    modelRuns("child-model", () => says("Two have parking."));
    await parentTurn("u-2", [() => continues(id), () => says("Asked.")]);

    expect((await results())[1]).toEqual({
      outcome: "succeeded",
      text: "Two have parking.",
    });
    expect(JSON.stringify(prompts.get("child-model")?.[0])).toContain(
      "Find hotels",
    );
  });

  it("works after a stopped Turn", async () => {
    toolSet.work = async () => {
      const stop = await app.request(`${BASE}/${(await child()).id}/cancel`, {
        method: "POST",
      });
      expect(stop.status).toBe(200);
      return "ok";
    };
    const id = await firstTask(() => saysThenCalls("Ten so far.", "w-1"));
    expect(await results()).toMatchObject([{ outcome: "stopped" }]);
    modelRuns("child-model", () => says("Two have parking."));
    await parentTurn("u-2", [() => continues(id), () => says("Asked.")]);

    expect((await results())[1]?.text).toBe("Two have parking.");
    expect(JSON.stringify(prompts.get("child-model")?.[0])).toContain(
      "Ten so far.",
    );
  });

  it("does not hand back an earlier answer when the later Turn wrote none", async () => {
    const id = await firstTask();
    // why: it ends before the model is called, so its messages still end with the request
    toolSet.load = () => Promise.reject(new Error("no Tools"));
    await parentTurn("u-2", [() => continues(id), () => says("Asked.")]);

    const [, second] = await results();
    expect(second.outcome).toBe("failed");
    expect(second.text).not.toContain("Ten hotels.");
  });

  it("keeps the User facts it began with, and never gets recaps", async () => {
    await memoryOn();
    const id = await firstTask();
    const { memory_snapshot: before } = await child();
    expect(before).toContain(FACT);
    modelRuns("child-model", () => says("Two have parking."));
    await parentTurn("u-2", [() => continues(id), () => says("Asked.")]);

    expect((await child()).memory_snapshot).toBe(before);
    expect(systemOf("child-model")).toContain(FACT);
    expect(systemOf("child-model")).not.toContain(RECAP);
  });

  it("reads a missing Session and one another Session started the same", async () => {
    const id = await firstTask();
    await pg.exec(`
      INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
        VALUES ('other-parent', '${WORKSPACE}', '${PARENT}');
      INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "parent_agent_session_id")
        VALUES ('foreign', '${WORKSPACE}', '${CHILD}', 'other-parent');
    `);
    const answers = [];
    for (const other of ["foreign", "missing", SESSION, "earlier"]) {
      await parentTurn(`u-${other}`, [
        () => continues(other),
        () => says("OK."),
      ]);
      expect(told()).toContain("started no Session with that id");
      expect(prompts.get("child-model")).toBeUndefined();
      answers.push(told());
    }
    expect(new Set(answers).size).toBe(1);
    expect(answers[0]).not.toContain("foreign");
    expect(await turnsOf(id)).toHaveLength(1);
    expect(await turnsOf("foreign")).toEqual([]);
  });

  it("refuses a Session of another Workspace, even one that names this parent", async () => {
    await firstTask();
    await pg.exec(`
      INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
        VALUES ('ws-2', '${ORG}', '${OWNER}', 'Other');
      INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "parent_agent_session_id")
        VALUES ('elsewhere', 'ws-2', '${CHILD}', '${SESSION}');
    `);
    await refusedWith("elsewhere", "started no Session with that id");
    await pg.exec(`DELETE FROM "workspace" WHERE "id" = 'ws-2'`);
  });

  it("refuses a Session of a different Sub-Agent from the one named", async () => {
    const id = await firstTask();
    await pg.exec(
      `UPDATE "agent" SET "sub_agent_ids" = '["${CHILD}", "grandchild"]' WHERE "id" = '${PARENT}'`,
    );
    try {
      await refusedWith(id, "belongs to a different one", [
        () => continues(id, "More", { subAgent: "Grandchild" }),
        () => says("OK."),
      ]);
    } finally {
      await pg.exec(
        `UPDATE "agent" SET "sub_agent_ids" = '["${CHILD}"]' WHERE "id" = '${PARENT}'`,
      );
    }
  });

  it.each<[string, string, string]>([
    [
      "archived",
      `UPDATE "agent" SET "archived_at" = now() WHERE "id" = '${CHILD}'`,
      `UPDATE "agent" SET "archived_at" = NULL WHERE "id" = '${CHILD}'`,
    ],
    [
      "detached",
      `UPDATE "agent" SET "workspace_id" = NULL, "organization_id" = '${ORG}' WHERE "id" = '${CHILD}'`,
      `UPDATE "agent" SET "workspace_id" = '${WORKSPACE}', "organization_id" = NULL WHERE "id" = '${CHILD}'`,
    ],
    [
      "no longer assigned",
      `UPDATE "agent" SET "sub_agent_ids" = '[]' WHERE "id" = '${PARENT}'`,
      `UPDATE "agent" SET "sub_agent_ids" = '["${CHILD}"]' WHERE "id" = '${PARENT}'`,
    ],
  ])(
    "refuses when its Sub-Agent was %s while the reply was being written",
    async (_how, change, undo) => {
      const id = await firstTask();
      try {
        await refusedWith(id, "Do not retry it", [
          async () => {
            await pg.exec(change);
            return continues(id);
          },
          () => says("OK."),
        ]);
      } finally {
        await pg.exec(undo);
      }
    },
  );

  it("says not to retry when the named Sub-Agent was gone before the reply began", async () => {
    const id = await firstTask();
    await pg.exec(
      `UPDATE "agent" SET "sub_agent_ids" = '["grandchild"]' WHERE "id" = '${PARENT}'`,
    );
    try {
      await refusedWith(id, "Do not retry it");
      expect(told()).not.toContain(id);
    } finally {
      await pg.exec(
        `UPDATE "agent" SET "sub_agent_ids" = '["${CHILD}"]' WHERE "id" = '${PARENT}'`,
      );
    }
  });

  it("refuses from a new direction once an earlier message is edited, and allows it after switching back", async () => {
    const id = await firstTask();
    const main = await leafOf(SESSION);
    await refusedWith(id, "not part of this conversation", undefined, null);

    await switchActivePath(SESSION, main);
    modelRuns("child-model", () => says("Two have parking."));
    await parentTurn("u-back", [() => continues(id), () => says("Asked.")]);
    expect(await turnsOf(id)).toHaveLength(2);

    // why: the first request is still on this path, only the second is not
    prompts.delete("child-model");
    await refusedWith(id, "not part of this conversation", undefined, main);
  });

  it("counts each request when two replies reuse one Tool call id", async () => {
    const id = await firstTask();
    const main = await leafOf(SESSION);
    const again = { toolCallId: "call-1" };
    modelRuns(
      "child-model",
      () => says("Two."),
      () => says("Three."),
    );
    await parentTurn("u-2", [
      () => continues(id, "Second", again),
      () => says("Asked."),
    ]);
    await parentTurn("u-3", [
      () => continues(id, "Third", again),
      () => says("Asked."),
    ]);
    expect(await turnsOf(id)).toHaveLength(3);

    prompts.delete("child-model");
    await refusedWith(id, "not part of this conversation", undefined, main);
  });

  it("refuses while it is still working", async () => {
    const release = Promise.withResolvers<string>();
    toolSet.work = () => release.promise;
    parentDelegates("Find hotels");
    modelRuns(
      "child-model",
      () => calls("work", "w-1"),
      () => says("Ten hotels."),
    );
    await submit();
    await parentEnded();
    const { id } = await child();
    modelRuns(
      "parent-model",
      () => continues(id),
      () => says("OK."),
    );
    const response = await startTurn({
      scope: ownerScope(),
      agentSessionId: SESSION,
      request: {
        trigger: "submit",
        message: message("u-2"),
        parentId: await leafOf(SESSION),
      },
      includeMemories: true,
      origin: "http://backend",
      caller: "owner",
    });
    void response.body?.cancel();
    await vi.waitFor(() => expect(told()).toContain("still working"), {
      timeout: 10_000,
    });
    expect(told()).not.toContain(id);
    release.resolve("worked");
    expect(await runRegistry.whenIdle(10_000)).toBe(true);
    expect(await results()).toEqual([
      { outcome: "succeeded", text: "Ten hotels." },
    ]);
    expect(await turnsOf(id)).toHaveLength(1);
  });

  it("lets one of two requests made at once through, and tells the other to wait", async () => {
    const id = await firstTask();
    modelRuns("child-model", () => says("Two have parking."));
    const input = { subAgent: "Child", task: "More", sessionId: id };
    await parentTurn("u-2", [
      () =>
        stream(
          [
            ...called(DELEGATE_TOOL_NAME, "call-a", input),
            ...called(DELEGATE_TOOL_NAME, "call-b", input),
          ],
          "tool-calls",
        ),
      () => says("Asked."),
    ]);
    expect(told()).toContain("still working");
    expect(told()).toContain("runs in the background");
    expect(told()).not.toContain("already in progress");
    expect(await turnsOf(id)).toHaveLength(2);
    expect((await results()).at(-1)?.text).toBe("Two have parking.");
  });

  it.each(["before it asks", "before its claim"])(
    "refuses once the reply that asked has ended, %s",
    async (when) => {
      const id = await firstTask();
      const parentTurnId = (await turnsOf(SESSION))[0].id;
      const live = `UPDATE "agent_session" SET "status" = 'running', "run_claim" = '${parentTurnId}' WHERE "id" = '${SESSION}'`;
      const ended = `UPDATE "agent_session" SET "status" = 'succeeded' WHERE "id" = '${SESSION}'`;
      await pg.exec(when === "before it asks" ? ended : live);
      if (when === "before its claim") {
        checked.then = () => pg.exec(ended).then(() => undefined);
      }
      const start = delegationFrom({
        parentAgentSessionId: SESSION,
        parentTurnId,
        ownerId: OWNER,
        waits: false,
      }).start({
        agentId: CHILD,
        text: "More",
        toolCallId: "call-2",
        continues: id,
      });
      await expect(start).rejects.toThrow("already ended");
      expect(await turnsOf(id)).toHaveLength(1);
    },
  );

  describe("when something changes between the first look and its claim", () => {
    const UNDO = `
      UPDATE "agent" SET "archived_at" = NULL, "workspace_id" = '${WORKSPACE}', "organization_id" = NULL WHERE "id" = '${CHILD}';
      UPDATE "agent" SET "sub_agent_ids" = '["${CHILD}"]' WHERE "id" = '${PARENT}';
    `;
    afterEach(() => pg.exec(UNDO));

    const startAfter = async (change: (id: string) => Promise<unknown>) => {
      const id = await firstTask();
      const delegation = delegationFrom({
        parentAgentSessionId: SESSION,
        ownerId: OWNER,
        waits: false,
      });
      checked.then = async () => {
        checked.then = () => Promise.resolve();
        await change(id);
      };
      modelRuns("child-model", () => says("Never."));
      const start = delegation.start({
        agentId: CHILD,
        text: "More",
        toolCallId: "call-2",
        continues: id,
      });
      return { id, start };
    };

    it.each<[string, string, string]>([
      [
        "its Sub-Agent is archived",
        `UPDATE "agent" SET "archived_at" = now() WHERE "id" = '${CHILD}'`,
        "Do not retry it",
      ],
      [
        "its Sub-Agent is detached",
        `UPDATE "agent" SET "workspace_id" = NULL, "organization_id" = '${ORG}' WHERE "id" = '${CHILD}'`,
        "Do not retry it",
      ],
      [
        "its Sub-Agent is unassigned",
        `UPDATE "agent" SET "sub_agent_ids" = '[]' WHERE "id" = '${PARENT}'`,
        "Do not retry it",
      ],
      [
        "the parent's Active path moves",
        `INSERT INTO "agent_session_message" ("id", "agent_session_id", "role", "parts") VALUES ('side', '${SESSION}', 'user', '[]');
         UPDATE "agent_session" SET "active_leaf_id" = 'side' WHERE "id" = '${SESSION}'`,
        "not part of this conversation",
      ],
      [
        "its Session is deleted",
        `DELETE FROM "agent_session" WHERE "parent_agent_session_id" = '${SESSION}'`,
        "started no Session with that id",
      ],
      [
        "another backend starts a Turn in it",
        `UPDATE "agent_session" SET "status" = 'running', "run_claim" = 'other', "run_heartbeat_at" = now() WHERE "parent_agent_session_id" = '${SESSION}'`,
        "still working",
      ],
      [
        "the Workspace is transferred",
        `UPDATE "workspace" SET "owner_id" = 'owner-2'`,
        "transferred",
      ],
    ])("is refused when %s", async (_what, change, reason) => {
      const { id, start } = await startAfter(() => pg.exec(change));
      await expect(start).rejects.toThrow(reason);
      expect(prompts.get("child-model")).toBeUndefined();
      expect((await turnsOf(id)).length).toBeLessThan(2);
    });

    it("is refused when another request came and went, which it would leave out", async () => {
      const { id, start } = await startAfter(async (sessionId) => {
        const other = delegationFrom({
          parentAgentSessionId: SESSION,
          ownerId: OWNER,
          waits: true,
        });
        modelRuns("child-model", () => says("Two have parking."));
        const { ended } = await other.start({
          agentId: CHILD,
          text: "Between",
          toolCallId: "call-between",
          continues: sessionId,
        });
        await ended;
        await pg.query(
          `UPDATE "agent_session_message" SET "metadata" = "metadata" || jsonb_build_object('delegatedSessions',
             "metadata"->'delegatedSessions' || jsonb_build_object('call-between', $1::text))
           WHERE "agent_session_id" = '${SESSION}' AND "role" = 'assistant'`,
          [sessionId],
        );
      });
      await expect(start).rejects.toThrow("still working");
      expect(await turnsOf(id)).toHaveLength(2);
    });
  });

  it("is still closed to the User and to A2A clients", async () => {
    const id = await firstTask();
    for (const caller of ["owner", "a2a", "parent"] as const) {
      await expect(
        startTurn({
          scope: ownerScope(),
          agentSessionId: id,
          request: {
            trigger: "submit",
            message: message("intruder"),
            parentId: await leafOf(id),
          },
          includeMemories: true,
          origin: "http://backend",
          caller,
        }),
      ).rejects.toThrow("belongs to a delegated task");
    }
    expect(await turnsOf(id)).toHaveLength(1);
  });

  describe.each(WAITING)("in a %s chain", (kind) => {
    const continuesOnce = (task?: string) => async () =>
      continues((await child()).id, task);

    it("waits for each answer, and counts the Token usage of both", async () => {
      await seedRoot(kind);
      modelRuns(
        "child-model",
        () => says("Ten hotels."),
        () => says("Two."),
      );
      modelRuns(
        "parent-model",
        () => delegates("Find hotels"),
        continuesOnce(),
        () => says("Two of ten."),
      );
      await runParent(kind);

      const { id } = await child();
      expect(await turnsOf(id)).toHaveLength(2);
      expect(told()).toContain("Two.");
      expect(told()).not.toContain("Ten hotels.");
      expect(JSON.stringify(prompts.get("child-model")?.[1])).toContain(
        "Ten hotels.",
      );
      const reply = await replyOf((await parentSession()).id);
      expect(reply?.metadata?.delegatedSessions).toEqual({
        "call-1": id,
        "call-2": id,
      });
      expect(JSON.stringify(reply?.metadata?.tokenUsage)).toContain("50");
    });

    it("fails without the first answer when the second Turn writes none", async () => {
      await seedRoot(kind);
      modelRuns("child-model", () => says("Ten hotels."));
      modelRuns(
        "parent-model",
        () => delegates("Find hotels"),
        async () => {
          toolSet.load = () => Promise.reject(new Error("no Tools"));
          return continues((await child()).id);
        },
        () => says("OK."),
      );
      await runParent(kind);
      expect(told()).toContain("did not complete");
      expect(told()).not.toContain("Ten hotels.");
    });

    it("tells the second of two requests made at once to wait, and leaves the first running", async () => {
      await seedRoot(kind);
      modelRuns(
        "child-model",
        () => says("Ten hotels."),
        () => says("Two."),
      );
      modelRuns(
        "parent-model",
        () => delegates("Find hotels"),
        async () => {
          const input = {
            subAgent: "Child",
            task: "More",
            sessionId: (await child()).id,
          };
          return stream(
            [
              ...called(DELEGATE_TOOL_NAME, "call-a", input),
              ...called(DELEGATE_TOOL_NAME, "call-b", input),
            ],
            "tool-calls",
          );
        },
        () => says("OK."),
      );
      await runParent(kind);
      const answers = JSON.stringify(prompts.get("parent-model")?.at(-1));
      expect(answers).toContain("still working");
      expect(answers).toContain("Two.");
      expect((await child()).status).toBe("succeeded");
    });
  });

  it("has no User facts under A2A with Memory off", async () => {
    await memoryOn();
    await seedRoot("a2a", false);
    modelRuns(
      "child-model",
      () => says("Ten hotels."),
      () => says("Two."),
    );
    modelRuns(
      "parent-model",
      () => delegates("Find hotels"),
      async () => continues((await child()).id),
      () => says("OK."),
    );
    await runParent("a2a");
    expect(prompts.get("child-model")).toHaveLength(2);
    expect(JSON.stringify(prompts.get("child-model"))).not.toContain(FACT);
    expect((await child()).memory_snapshot).toBeNull();
  });

  it("is refused under A2A once the client's token is deleted", async () => {
    await seedRoot("a2a");
    modelRuns(
      "child-model",
      () => says("Ten hotels."),
      () => says("Never."),
    );
    modelRuns(
      "parent-model",
      () => delegates("Find hotels"),
      async () => {
        await pg.exec(`DELETE FROM "a2a_token" WHERE "id" = 'tok-1'`);
        return continues((await child()).id);
      },
      () => says("OK."),
    );
    await runParent("a2a");
    expect(prompts.get("child-model")).toHaveLength(1);
    expect(await turnsOf((await child()).id)).toHaveLength(1);
  });
});
