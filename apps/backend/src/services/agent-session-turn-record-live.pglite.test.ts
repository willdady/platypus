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
import { asc, eq } from "drizzle-orm";
import type {
  LanguageModelV3CallOptions,
  LanguageModelV3StreamPart,
} from "@ai-sdk/provider";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import type { TurnSubmitData } from "@platypus/schemas";
import { z } from "zod";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import {
  agentSession,
  agentSessionMessage,
  agentSessionTurn,
  trigger as triggerTable,
} from "../db/schema.ts";
import {
  currentCausingAgents,
  currentOriginatingTrigger,
} from "../event-causation.ts";
import {
  makePluginContext,
  mockSession,
  useTempDiskStorage,
} from "../test-utils.ts";
import { composeToolSet, registerToolSet } from "../tools/index.ts";
import { CORE_BUILTIN_OWNER } from "../plugins/registry.ts";

const TOOLSET_ID = "test.turn-record-2707";

// why: what loop protection sees while the model loop runs a Tool
const seenInLoop: Array<{
  chain: string[];
  triggerId: string | null;
}> = [];

registerToolSet(
  TOOLSET_ID,
  composeToolSet({
    id: TOOLSET_ID,
    pluginName: CORE_BUILTIN_OWNER,
    isCore: true,
    plugin: makePluginContext(),
    contribution: {
      name: "Turn record test",
      category: "Test",
      description: "A Tool that reports the causation it runs under",
      tools: {
        causation: {
          inputSchema: z.object({}),
          execute: () => {
            seenInLoop.push({
              chain: [...currentCausingAgents()],
              triggerId: currentOriginatingTrigger() ?? null,
            });
            return Promise.resolve("ok");
          },
        },
      },
    },
  }),
);

const { holder, models } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  models: new Map<string, MockLanguageModelV3>(),
}));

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
  }),
}));

useTempDiskStorage();

const { startTurn } = await import("./turn-start.ts");
const { fireTrigger } = await import("./trigger-firing.ts");
const { deleteMessage } = await import("./agent-session-messages.ts");
const { recoverStuckAgentSessions } =
  await import("./agent-session-run-lifecycle.ts");
const { runRegistry } = await import("../runs/run-registry.ts");
const { workspaceScopeForA2a } = await import("../scope.ts");
const { default: app } = await import("../server.ts");
const { DELEGATE_TOOL_NAME } = await import("../tools/turn-tool-names.ts");

const ORG = "org-1";
const WORKSPACE = "ws-1";
const OWNER = "owner-1";
const PARENT = "parent-agent";
const CHILD = "child-agent";
const TRIGGER = "trigger-1";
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

type Reply = {
  stream: ReadableStream<LanguageModelV3StreamPart>;
};

const stream = (
  parts: LanguageModelV3StreamPart[],
  unified: "stop" | "length" | "tool-calls" = "stop",
): Promise<Reply> =>
  Promise.resolve({
    stream: convertArrayToReadableStream<LanguageModelV3StreamPart>([
      { type: "stream-start", warnings: [] },
      ...parts,
      { type: "finish", finishReason: { unified, raw: unified }, usage: USAGE },
    ]),
  });

const says = (text: string, finish: "stop" | "length" = "stop") =>
  stream(
    [
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: text },
      { type: "text-end", id: "t" },
    ],
    finish,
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

const delegates = (toolCallId = "call-1") =>
  calls(DELEGATE_TOOL_NAME, toolCallId, { subAgent: "Child", task: "Look" });

// why: some text, then nothing until the run is aborted or released
const hangs = (signal: AbortSignal | undefined, release?: Promise<void>) =>
  Promise.resolve({
    stream: new ReadableStream<LanguageModelV3StreamPart>({
      async start(controller) {
        controller.enqueue({ type: "stream-start", warnings: [] });
        controller.enqueue({ type: "text-start", id: "t" });
        controller.enqueue({ type: "text-delta", id: "t", delta: "Partial" });
        const aborted = new Promise<void>((resolve) => {
          signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        await Promise.race([aborted, ...(release ? [release] : [])]);
        if (signal?.aborted) {
          controller.error(signal.reason);
          return;
        }
        controller.enqueue({ type: "text-end", id: "t" });
        controller.enqueue({
          type: "finish",
          finishReason: { unified: "stop", raw: "stop" },
          usage: USAGE,
        });
        controller.close();
      },
    }),
  });

type Step = (options: LanguageModelV3CallOptions) => Promise<Reply>;

const modelRuns = (modelId: string, ...steps: Step[]) => {
  let call = 0;
  models.set(
    modelId,
    new MockLanguageModelV3({
      doStream: (options) => {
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
const db = () => holder.db!;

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
      VALUES ('att-1', '${WORKSPACE}', 'provider', 'p1');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "sub_agent_ids", "avatar_color")
      VALUES ('${CHILD}', '${WORKSPACE}', 'p1', 'Child', 'Works', 'child-model', '[]', 0),
             ('${PARENT}', '${WORKSPACE}', 'p1', 'Parent', 'Coordinates', 'parent-model', '["${CHILD}"]', 0);
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('${TRIGGER}', '${WORKSPACE}', '${PARENT}', 'cron', 'Nightly', 'Go',
              '{"cronExpression":"0 * * * *","timezone":"UTC","isOneOff":false}');
    INSERT INTO "a2a_endpoint" ("id", "workspace_id", "agent_id", "name", "description")
      VALUES ('ep-1', '${WORKSPACE}', '${PARENT}', 'Helper', 'Helps');
    INSERT INTO "a2a_token" ("id", "endpoint_id", "name", "token_hash", "token_created_at", "token_expires_at")
      VALUES ('tok-1', 'ep-1', 'Hermes', 'h1', now(), now() + interval '30 days');
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubEnv("MAX_AUTOMATIC_TURNS", "0");
  models.clear();
  seenInLoop.length = 0;
  mockSession({
    id: OWNER,
    name: "Olive",
    email: "olive@example.com",
    role: "user",
  });
  await pg.exec(`
    DELETE FROM "agent_session";
    DELETE FROM "trigger_run";
    UPDATE "agent" SET "max_steps" = null, "tool_set_ids" = '["${TOOLSET_ID}"]'::jsonb;
  `);
});

const turnsOf = (agentSessionId: string) =>
  db()
    .select()
    .from(agentSessionTurn)
    .where(eq(agentSessionTurn.agentSessionId, agentSessionId))
    .orderBy(asc(agentSessionTurn.startedAt));

const allTurns = () =>
  db().select().from(agentSessionTurn).orderBy(asc(agentSessionTurn.startedAt));

const sessions = () =>
  db().select().from(agentSession).orderBy(asc(agentSession.createdAt));

const messagesOf = (agentSessionId: string, role: "user" | "assistant") =>
  db()
    .select()
    .from(agentSessionMessage)
    .where(eq(agentSessionMessage.agentSessionId, agentSessionId))
    .orderBy(asc(agentSessionMessage.createdAt))
    .then((rows) => rows.filter((row) => row.role === role));

const settled = (turnCount: number) =>
  vi.waitFor(
    async () => {
      const turns = await allTurns();
      expect(turns).toHaveLength(turnCount);
      expect(turns.filter((turn) => turn.status === "running")).toEqual([]);
      expect(runRegistry.heldRuns()).toEqual([]);
    },
    { timeout: 10_000 },
  );

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const { runId } of runRegistry.heldRuns()) runRegistry.cancel(runId);
  await runRegistry.whenIdle(2_000);
  const running = (await sessions())
    .filter((session) => session.status === "running")
    .map((session) => session.id);
  // why: whatever a test did, no record may outlive its Session's run
  expect(
    (await allTurns())
      .filter((turn) => turn.status === "running")
      .map((turn) => turn.agentSessionId)
      .filter((id) => !running.includes(id)),
  ).toEqual([]);
});

const start = async (request: TurnSubmitData) => {
  const response = await startTurn({
    scope: {
      principal: { kind: "user", userId: OWNER, name: "Olive" },
      orgId: ORG,
      workspaceId: WORKSPACE,
      isWorkspaceOwner: true,
    },
    agentSessionId: SESSION,
    request,
    includeMemories: true,
    origin: "http://backend",
    caller: "owner",
    flushIntervalMs: 10,
  });
  void response.text().catch(() => undefined);
};

const submit = (id = "u-1", parentId: string | null = null) =>
  start({
    trigger: "submit",
    agentId: PARENT,
    message: { id, role: "user", parts: [{ type: "text", text: "Hello" }] },
    parentId,
  });

const cancelForShutdown = (runId: string) => {
  const stopping = vi
    .spyOn(runRegistry, "stopping", "get")
    .mockReturnValue(true);
  runRegistry.cancel(runId);
  stopping.mockRestore();
};

const usage = (calls: number, model = "parent-model") => [
  {
    providerId: "p1",
    model,
    inputTokens: 10 * calls,
    outputTokens: 4 * calls,
  },
];

describe("the User's own Session", () => {
  it("records a completed Turn", async () => {
    modelRuns(
      "parent-model",
      () => calls("causation", "c1"),
      () => says("Hi."),
    );

    await submit();
    await settled(1);

    const [reply] = await messagesOf(SESSION, "assistant");
    const [turn] = await turnsOf(SESSION);
    expect(turn).toEqual({
      id: expect.any(String) as string,
      agentSessionId: SESSION,
      messageId: "u-1",
      requestedBy: "user",
      parentAgentSessionId: null,
      parentTurnId: null,
      parentToolCallId: null,
      causingAgentIds: [PARENT],
      originatingTriggerId: null,
      status: "succeeded",
      replyId: reply.id,
      error: null,
      truncatedByTokenLimit: false,
      stoppedAtStepLimit: false,
      usageByModel: usage(2),
      startedAt: expect.any(Date) as Date,
      endedAt: expect.any(Date) as Date,
    });
    expect(seenInLoop).toEqual([{ chain: [PARENT], triggerId: null }]);
  });

  it("records a failed Turn with its error", async () => {
    vi.stubEnv("CHAT_PER_STEP_TIMEOUT_MS", "1000");
    modelRuns(
      "parent-model",
      () => calls("causation", "c1"),
      ({ abortSignal }) => hangs(abortSignal),
    );

    await submit();
    await settled(1);

    const [turn] = await turnsOf(SESSION);
    expect(turn).toMatchObject({
      requestedBy: "user",
      messageId: "u-1",
      status: "failed",
      replyId: (await messagesOf(SESSION, "assistant")).at(0)?.id,
      usageByModel: usage(1),
    });
    expect(turn.error).toContain("timeout");
  });

  it.each<[string, Step, string | null]>([
    [
      "the Provider rejects the call",
      () => Promise.reject(new Error("401 bad key")),
      null,
    ],
    [
      "the stream reports an error after some text",
      () =>
        stream([
          { type: "text-start", id: "t" },
          { type: "text-delta", id: "t", delta: "Partial" },
          { type: "error", error: new Error("401 bad key") },
        ]),
      "Partial",
    ],
  ])("saves a reply as failed when %s", async (_name, step, written) => {
    modelRuns("parent-model", step);

    await submit();
    await settled(1);

    expect(await sessions()).toMatchObject([{ status: "failed" }]);
    const [turn] = await turnsOf(SESSION);
    expect(turn.status).toBe("failed");
    expect(turn.error).toContain("401 bad key");
    if (written) {
      const [reply] = await messagesOf(SESSION, "assistant");
      expect(turn.replyId).toBe(reply.id);
      expect(JSON.stringify(reply.parts)).toContain(written);
    }
  });

  it("records a Turn that fails during Turn resolution, with the error", async () => {
    await expect(submit()).rejects.toThrow("No mock model for parent-model");
    await settled(1);

    const [turn] = await turnsOf(SESSION);
    expect(turn).toMatchObject({
      messageId: "u-1",
      status: "failed",
      replyId: null,
      usageByModel: null,
    });
    expect(turn.error).toContain("No mock model for parent-model");
    expect(turn.endedAt).not.toBeNull();
  });

  it("records a stopped Turn with the reply it had written and the usage so far", async () => {
    modelRuns(
      "parent-model",
      () => calls("causation", "c1"),
      ({ abortSignal }) => hangs(abortSignal),
    );
    await submit();
    await vi.waitFor(async () =>
      expect(JSON.stringify(await messagesOf(SESSION, "assistant"))).toContain(
        "Partial",
      ),
    );

    const stop = await app.request(`${BASE}/${SESSION}/cancel`, {
      method: "POST",
    });
    expect(stop.status).toBe(200);
    await settled(1);

    const [reply] = await messagesOf(SESSION, "assistant");
    expect(await turnsOf(SESSION)).toMatchObject([
      {
        requestedBy: "user",
        status: "cancelled",
        replyId: reply.id,
        error: null,
        usageByModel: usage(1),
      },
    ]);
  });

  it("ends the record of a Turn cut off by a shutdown, and says so", async () => {
    modelRuns("parent-model", ({ abortSignal }) => hangs(abortSignal));
    await submit();
    await vi.waitFor(async () =>
      expect(await messagesOf(SESSION, "assistant")).toHaveLength(1),
    );

    cancelForShutdown(SESSION);
    await settled(1);

    expect(await turnsOf(SESSION)).toMatchObject([
      {
        status: "cancelled",
        error: "Platypus restarted before this Turn finished",
      },
    ]);
    expect(await sessions()).toMatchObject([{ status: "cancelled" }]);
  });

  it.each<[string, number | null, Step, object]>([
    [
      "Output ceiling",
      null,
      () => says("Cut", "length"),
      { truncatedByTokenLimit: true, stoppedAtStepLimit: false },
    ],
    [
      "Step ceiling",
      1,
      () => calls("causation", "c1"),
      { truncatedByTokenLimit: false, stoppedAtStepLimit: true },
    ],
  ])("records that a Turn hit the %s", async (_name, maxSteps, step, flags) => {
    await pg.query(`UPDATE "agent" SET "max_steps" = $1`, [maxSteps]);
    modelRuns("parent-model", step);

    await submit();
    await settled(1);

    expect(await turnsOf(SESSION)).toMatchObject([
      { status: "succeeded", ...flags },
    ]);
  });

  it("records a regenerate as a new Turn answering the same message", async () => {
    modelRuns(
      "parent-model",
      () => says("First."),
      () => says("Second."),
    );
    await submit();
    await settled(1);
    const [first] = await turnsOf(SESSION);

    await start({
      trigger: "regenerate-message",
      agentId: PARENT,
      messageId: first.replyId!,
    });
    await settled(2);

    const [unchanged, second] = await turnsOf(SESSION);
    expect(unchanged).toEqual(first);
    expect(second).toMatchObject({
      messageId: "u-1",
      requestedBy: "user",
      status: "succeeded",
    });
    expect(second.id).not.toBe(first.id);
    expect(second.replyId).not.toBe(first.replyId);
    expect(await messagesOf(SESSION, "assistant")).toHaveLength(2);
  });

  it.each<[string, { automatic?: true }, string | null]>([
    ["a reply to the User", {}, "u-1"],
    ["an automatic reply, which answers no message", { automatic: true }, null],
  ])(
    "records a Tool approval's answer as a new Turn that continues %s",
    async (_name, metadata, messageId) => {
      modelRuns(
        "parent-model",
        () => says("First."),
        () => says("Done."),
      );
      await submit();
      await settled(1);
      const [first] = await turnsOf(SESSION);
      await db()
        .update(agentSessionMessage)
        .set({
          metadata,
          parts: [
            {
              type: "tool-causation",
              toolCallId: "tc-1",
              state: "approval-requested",
              input: {},
              approval: { id: "ap-1" },
            },
          ] as unknown as (typeof agentSessionMessage.$inferInsert)["parts"],
        })
        .where(eq(agentSessionMessage.id, first.replyId!));

      await start({
        trigger: "respond-to-approvals",
        agentId: PARENT,
        messageId: first.replyId!,
        responses: [{ approvalId: "ap-1", approved: true }],
      });
      await settled(2);

      const [unchanged, second] = await turnsOf(SESSION);
      expect(unchanged).toEqual(first);
      expect(second).toMatchObject({
        messageId,
        requestedBy: "user",
        status: "succeeded",
        replyId: first.replyId,
      });
    },
  );

  it("ends a crashed Turn's record once, whatever the old run does later", async () => {
    const release = Promise.withResolvers<void>();
    modelRuns("parent-model", ({ abortSignal }) =>
      hangs(abortSignal, release.promise),
    );
    await submit();
    await vi.waitFor(async () =>
      expect(await messagesOf(SESSION, "assistant")).toHaveLength(1),
    );
    await pg.exec(
      `UPDATE "agent_session" SET "run_heartbeat_at" = now() - interval '10 minutes'`,
    );

    await recoverStuckAgentSessions();

    const [recovered] = await turnsOf(SESSION);
    const [reply] = await messagesOf(SESSION, "assistant");
    expect(recovered).toMatchObject({
      status: "failed",
      replyId: reply.id,
      error: "Platypus restarted before this Turn finished",
    });
    expect(recovered.endedAt).not.toBeNull();

    await recoverStuckAgentSessions();
    release.resolve();
    await settled(1);
    expect(await turnsOf(SESSION)).toEqual([recovered]);
  });

  it("keeps the record when its messages are deleted, and removes it with the Session", async () => {
    modelRuns("parent-model", () => says("Hi."));
    await submit();
    await settled(1);
    const [turn] = await turnsOf(SESSION);

    await deleteMessage(SESSION, turn.replyId!);
    await deleteMessage(SESSION, "u-1");
    expect(await turnsOf(SESSION)).toEqual([turn]);

    const deleted = await app.request(`${BASE}/${SESSION}`, {
      method: "DELETE",
    });
    expect(deleted.ok).toBe(true);
    expect(await allTurns()).toEqual([]);
  });
});

describe("a delegated Session", () => {
  const childUses = () =>
    modelRuns(
      "child-model",
      () => calls("causation", "child-call"),
      () => says("Found it."),
    );

  const childSession = async () => {
    const child = (await sessions()).find(
      (session) => session.parentAgentSessionId !== null,
    );
    if (!child) throw new Error("No delegated Session");
    return child;
  };

  it("names the User's Session, its Turn and the Tool call, and the result starts an Automatic Turn", async () => {
    vi.stubEnv("MAX_AUTOMATIC_TURNS", "10");
    const release = Promise.withResolvers<void>();
    childUses();
    const held = models.get("child-model")!;
    const doStream = held.doStream.bind(held);
    held.doStream = async (options) => {
      await release.promise;
      return doStream(options);
    };
    modelRuns(
      "parent-model",
      () => delegates("call-own"),
      () => says("Started."),
      () => calls("causation", "automatic-call"),
      () => says("The task is done."),
    );

    await submit();
    await vi.waitFor(
      async () =>
        expect((await turnsOf(SESSION)).at(0)?.status).toBe("succeeded"),
      { timeout: 10_000 },
    );
    release.resolve();
    await settled(3);

    const [asked, automatic] = await turnsOf(SESSION);
    const child = await childSession();
    const [task] = await messagesOf(child.id, "user");
    const [answer] = await messagesOf(child.id, "assistant");
    expect(await turnsOf(child.id)).toMatchObject([
      {
        messageId: task.id,
        requestedBy: "agent",
        parentAgentSessionId: SESSION,
        parentTurnId: asked.id,
        parentToolCallId: "call-own",
        causingAgentIds: [PARENT, CHILD],
        originatingTriggerId: null,
        status: "succeeded",
        replyId: answer.id,
        usageByModel: usage(2, "child-model"),
      },
    ]);
    expect(automatic).toMatchObject({
      messageId: null,
      requestedBy: "automatic",
      parentAgentSessionId: null,
      parentTurnId: null,
      parentToolCallId: null,
      causingAgentIds: [PARENT],
      status: "succeeded",
      replyId: (await messagesOf(SESSION, "assistant")).at(-1)?.id,
      usageByModel: usage(2),
    });
    expect(asked).toMatchObject({ requestedBy: "user", messageId: "u-1" });
    expect(seenInLoop).toEqual([
      { chain: [PARENT, CHILD], triggerId: null },
      { chain: [PARENT], triggerId: null },
    ]);
  });

  it("names a Trigger run's Session and the Tool call, and stores the Trigger's chain", async () => {
    childUses();
    modelRuns(
      "parent-model",
      () => delegates("call-trigger"),
      () => says("Done."),
    );
    const [trigger] = await db().select().from(triggerTable);

    expect(await fireTrigger(trigger, { kind: "cron" })).toBe("ran");

    const child = await childSession();
    const parent = (await sessions()).find((session) => session.triggerRunId);
    expect(await allTurns()).toMatchObject([
      {
        agentSessionId: child.id,
        requestedBy: "agent",
        parentAgentSessionId: parent?.id,
        parentTurnId: null,
        parentToolCallId: "call-trigger",
        causingAgentIds: [PARENT, CHILD],
        originatingTriggerId: TRIGGER,
        status: "succeeded",
      },
    ]);
    expect(seenInLoop).toEqual([
      { chain: [PARENT, CHILD], triggerId: TRIGGER },
    ]);
  });

  it("names an A2A Session and the Tool call", async () => {
    childUses();
    modelRuns(
      "parent-model",
      () => delegates("call-a2a"),
      () => says("Done."),
    );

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
        message: {
          id: "u-1",
          role: "user",
          parts: [{ type: "text", text: "Hello" }],
        },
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
    await settled(1);

    expect(await allTurns()).toMatchObject([
      {
        agentSessionId: (await childSession()).id,
        requestedBy: "agent",
        parentAgentSessionId: SESSION,
        parentTurnId: null,
        parentToolCallId: "call-a2a",
        causingAgentIds: [PARENT, CHILD],
        originatingTriggerId: null,
        status: "succeeded",
      },
    ]);
    expect(seenInLoop).toEqual([{ chain: [PARENT, CHILD], triggerId: null }]);
  });

  it("records a failed task with its error", async () => {
    modelRuns("child-model", () => Promise.reject(new Error("401 bad key")));
    modelRuns(
      "parent-model",
      () => delegates(),
      () => says("Started."),
    );

    await submit();
    await settled(2);

    const [turn] = await turnsOf((await childSession()).id);
    expect(turn).toMatchObject({ requestedBy: "agent", status: "failed" });
    expect(turn.error).toContain("401 bad key");
  });

  it("ends its record failed when a shutdown cuts it off, as its Session does", async () => {
    modelRuns("child-model", ({ abortSignal }) => hangs(abortSignal));
    modelRuns(
      "parent-model",
      () => delegates(),
      () => says("Started."),
    );
    await submit();
    await vi.waitFor(async () => {
      expect((await turnsOf(SESSION)).at(0)?.status).toBe("succeeded");
      expect(runRegistry.heldRuns()).toHaveLength(1);
    });

    cancelForShutdown((await childSession()).id);
    await settled(2);

    const child = await childSession();
    expect(child.status).toBe("failed");
    expect(await turnsOf(child.id)).toMatchObject([
      {
        status: "failed",
        error: "Platypus restarted before this Turn finished",
      },
    ]);
  });
});
