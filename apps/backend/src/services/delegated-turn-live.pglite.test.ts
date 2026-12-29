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
import { registerToolSet } from "../tools/index.ts";
import { createNotificationTools } from "../tools/notification.ts";

const TOOLSET = "test.delegated-turn-2708";
const FACT = "Olive prefers trains.";
const RECAP = "Child and Olive talked about ferries.";

const { holder, models, toolSet, prompts, offered } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  models: new Map<string, MockLanguageModelV3>(),
  prompts: new Map<string, LanguageModelV3CallOptions["prompt"][]>(),
  offered: new Map<string, string[]>(),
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

const { startTurn } = await import("./turn-start.ts");
const { delegatedAuthority } = await import("./delegated-authority.ts");
const { runRegistry } = await import("../runs/run-registry.ts");
const { workspaceScopeForA2a } = await import("../scope.ts");
const { default: app } = await import("../server.ts");
const { DELEGATE_TOOL_NAME, LOAD_SKILL_TOOL_NAME } =
  await import("../tools/turn-tool-names.ts");
const { SUB_AGENT_HANDOVER_INSTRUCTION } = await import("../system-prompt.ts");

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

type Reply = { stream: ReadableStream<LanguageModelV3StreamPart> };
type Step = (options: LanguageModelV3CallOptions) => Promise<Reply>;

const stream = (
  parts: LanguageModelV3StreamPart[],
  unified: "stop" | "tool-calls",
): Promise<Reply> =>
  Promise.resolve({
    stream: convertArrayToReadableStream<LanguageModelV3StreamPart>([
      { type: "stream-start", warnings: [] },
      ...parts,
      { type: "finish", finishReason: { unified, raw: unified }, usage: USAGE },
    ]),
  });

const says = (text: string) =>
  stream(
    [
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: text },
      { type: "text-end", id: "t" },
    ],
    "stop",
  );

const calls = (toolName: string, toolCallId: string, input: object = {}) =>
  stream(
    [
      { type: "tool-input-start", id: toolCallId, toolName },
      { type: "tool-input-end", id: toolCallId },
      {
        type: "tool-call",
        toolCallId,
        toolName,
        input: JSON.stringify(input),
      },
    ],
    "tool-calls",
  );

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
      doGenerate: () => Promise.reject(new Error("no generation")),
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
  mockSession({
    id: OWNER,
    name: "Olive",
    email: "olive@example.com",
    role: "user",
  });
  await pg.exec(`
    DELETE FROM "agent_session";
    DELETE FROM "notification";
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
          onStarted: started.resolve,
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
