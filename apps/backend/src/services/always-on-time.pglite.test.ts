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
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { useTempDiskStorage } from "../test-utils.ts";
import type { RunInput, RunSink } from "../runs/types.ts";
import type { WorkspaceScope } from "../scope.ts";
import type { PlatypusUIMessage } from "../types.ts";
import type { ToolUIPart } from "ai";

const { holder, providerState } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  providerState: {
    models: new Map<string, MockLanguageModelV3>(),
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
  { type: "text-delta", id, delta: text },
  { type: "text-end", id },
  {
    type: "finish",
    finishReason: { unified: "stop", raw: "stop" },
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

const textReply = (text: string, id = `t${Math.random()}`) =>
  Promise.resolve({
    stream: convertArrayToReadableStream(streamChunks(text, id)),
  });

const toolReply = (toolName: string, toolCallId: string, input = "{}") =>
  Promise.resolve({
    stream: convertArrayToReadableStream(
      toolCallChunks(toolName, toolCallId, input),
    ),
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

const { agentRunner } = await import("../runs/agent-runner.ts");
const { runRegistry } = await import("../runs/run-registry.ts");
const { startTurn } = await import("./turn-start.ts");
const { workspaceScopeForA2a, workspaceScopeForTrigger } =
  await import("../scope.ts");

const ORG = "org-1";
const WORKSPACE = "ws-1";
const OWNER = "owner-1";
const TIMEZONE = "Australia/Melbourne";
const DATE_AGENT = "date-agent";
const PARENT_AGENT = "parent-agent";
const CHILD_AGENT = "child-agent";
const DATE_MODEL = "date-model";
const CHILD_MODEL = "child-model";

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at", "timezone")
      VALUES ('${OWNER}', 'Olive', 'olive@example.com', true, now(), now(), '${TIMEZONE}');
    INSERT INTO "organization" ("id", "name") VALUES ('${ORG}', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('${WORKSPACE}', '${ORG}', '${OWNER}', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p1', '${ORG}', 'Provider', 'OpenAI', 'key', '[{"id":"${DATE_MODEL}","passthroughFileTypes":[]},{"id":"${CHILD_MODEL}","passthroughFileTypes":[]}]'::jsonb, '${DATE_MODEL}');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || '${WORKSPACE}', '${WORKSPACE}', 'provider', 'p1');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('${DATE_AGENT}', '${WORKSPACE}', 'p1', 'Date Agent', 'Answers dates', '${DATE_MODEL}', 0);
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('${PARENT_AGENT}', '${WORKSPACE}', 'p1', 'Parent', 'Delegates', '${DATE_MODEL}', 0);
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('${CHILD_AGENT}', '${WORKSPACE}', 'p1', 'Child', 'Answers dates', '${CHILD_MODEL}', 0);
    UPDATE "agent" SET "sub_agent_ids" = '["${CHILD_AGENT}"]'::jsonb
      WHERE "id" = '${PARENT_AGENT}';
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  providerState.models.clear();
  await pg.exec(`DELETE FROM "agent_session"`);
});

afterEach(async () => {
  for (const { runId } of runRegistry.heldRuns()) runRegistry.cancel(runId);
  await runRegistry.whenIdle(2_000);
});

class MemorySink implements RunSink {
  status?: string;
  messages: PlatypusUIMessage[] = [];

  onStart({ messages }: { messages: PlatypusUIMessage[] }): Promise<void> {
    this.messages = messages;
    return Promise.resolve();
  }
  onResolved(): Promise<void> {
    return Promise.resolve();
  }
  onProgress({ messages }: { messages: PlatypusUIMessage[] }): Promise<void> {
    this.messages = messages;
    return Promise.resolve();
  }
  onFinish({
    messages,
    status,
  }: {
    messages: PlatypusUIMessage[];
    status: string;
  }): Promise<void> {
    this.messages = messages;
    this.status = status;
    return Promise.resolve();
  }
}

const captured = () => ({
  toolNames: [] as string[][],
  prompts: [] as LanguageModelV3CallOptions["prompt"][],
});

type Captured = ReturnType<typeof captured>;

const dateModel = (seen: Captured) => {
  let call = 0;
  return new MockLanguageModelV3({
    doStream: (options) => {
      call += 1;
      seen.toolNames.push((options.tools ?? []).map((t) => t.name));
      seen.prompts.push(options.prompt);
      if (call === 1) return toolReply("getCurrentTime", "time-1");
      return textReply("Today is the day.", `text-${call}`);
    },
    doGenerate: () => Promise.reject(new Error("no generation")),
  });
};

const inputFor = (runId: string, agentId: string): RunInput => ({
  runId,
  request: { agentId },
  messages: [
    {
      id: `u-${runId}`,
      role: "user",
      parts: [{ type: "text", text: "What's today's date?" }],
    },
  ],
  includeMemories: false,
});

const expectTimeToolNames = (seen: Captured) => {
  expect(seen.toolNames.length).toBeGreaterThanOrEqual(2);
  for (const names of seen.toolNames) {
    expect(names).toEqual(
      expect.arrayContaining(["getCurrentTime", "convertTimezone"]),
    );
  }
};

const expectTimeTools = (seen: Captured, sink: MemorySink) => {
  expectTimeToolNames(seen);
  const toolPart = sink.messages
    .flatMap((message) => message.parts)
    .find((part) => (part.type as string) === "tool-getCurrentTime") as
    ToolUIPart | undefined;
  expect(toolPart).toMatchObject({
    state: "output-available",
    output: { timezone: TIMEZONE },
  });
};

const userScope: WorkspaceScope = {
  orgId: ORG,
  workspaceId: WORKSPACE,
  isWorkspaceOwner: true,
  principal: { kind: "user", userId: OWNER, name: "Olive" },
};

const triggerScope = workspaceScopeForTrigger({
  triggerId: "tr-1",
  workspaceId: WORKSPACE,
  organizationId: ORG,
  ownerUserId: OWNER,
  ownerName: "Olive",
});

const a2aScope = workspaceScopeForA2a({
  endpointId: "ep-1",
  tokenId: "tok-1",
  tokenName: "Client",
  workspaceId: WORKSPACE,
  organizationId: ORG,
  ownerUserId: OWNER,
});

describe("every run gets the time tools", () => {
  it("gives a Session's Agent with no Tool sets the time tools in the User's timezone", async () => {
    const seen = captured();
    providerState.models.set(DATE_MODEL, dateModel(seen));
    const sink = new MemorySink();
    const runId = "session-run";

    const response = await agentRunner.stream({
      scope: userScope,
      input: inputFor(runId, DATE_AGENT),
      sink,
      options: {
        origin: "http://localhost:4000",
        frontendUrl: "http://localhost:3000",
      },
    });
    await response.text();
    await vi.waitFor(() => expect(sink.status).toBe("succeeded"));

    expectTimeTools(seen, sink);
  });

  it("gives a Trigger run's Agent with no Tool sets the time tools in the Owner's timezone", async () => {
    const seen = captured();
    providerState.models.set(DATE_MODEL, dateModel(seen));
    const sink = new MemorySink();

    await agentRunner.generate({
      scope: triggerScope,
      input: inputFor("trigger-run", DATE_AGENT),
      sink,
      options: { frontendUrl: "http://localhost:3000" },
    });

    expect(sink.status).toBe("succeeded");
    expectTimeTools(seen, sink);
  });

  it("gives an A2A Session's Agent with no Tool sets the time tools in the Owner's timezone", async () => {
    const seen = captured();
    providerState.models.set(DATE_MODEL, dateModel(seen));
    const sink = new MemorySink();

    const response = await agentRunner.stream({
      scope: a2aScope,
      input: inputFor("a2a-run", DATE_AGENT),
      sink,
      options: {
        origin: "http://localhost:4000",
        frontendUrl: "http://localhost:3000",
      },
    });
    await response.text();
    await vi.waitFor(() => expect(sink.status).toBe("succeeded"));

    expectTimeTools(seen, sink);
  });

  it("gives a delegated task the time tools even when its Agent has no Tool sets", async () => {
    const parentSeen = captured();
    const childSeen = captured();
    let parentCall = 0;
    providerState.models.set(
      DATE_MODEL,
      new MockLanguageModelV3({
        doStream: (options) => {
          parentCall += 1;
          parentSeen.toolNames.push((options.tools ?? []).map((t) => t.name));
          if (parentCall === 1) {
            return toolReply(
              "delegate",
              "delegate-1",
              JSON.stringify({
                subAgent: "Child",
                task: "What's today's date?",
              }),
            );
          }
          return textReply("The child answered.", `parent-text-${parentCall}`);
        },
        doGenerate: () => Promise.reject(new Error("no generation")),
      }),
    );
    providerState.models.set(CHILD_MODEL, dateModel(childSeen));
    await pg.query(
      `INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
       VALUES ('delegation-run', $1, $2)`,
      [WORKSPACE, PARENT_AGENT],
    );

    const response = await startTurn({
      scope: userScope,
      agentSessionId: "delegation-run",
      request: {
        trigger: "submit",
        agentId: PARENT_AGENT,
        message: {
          id: "u-delegation-run",
          role: "user",
          parts: [{ type: "text", text: "What's today's date?" }],
        },
        parentId: null,
      },
      includeMemories: false,
      origin: "http://localhost:4000",
      caller: "owner",
    });
    await response.text();
    await vi.waitFor(() =>
      expect(childSeen.toolNames.length).toBeGreaterThanOrEqual(2),
    );

    expect(parentSeen.toolNames[0]).toEqual(
      expect.arrayContaining(["delegate", "getCurrentTime", "convertTimezone"]),
    );
    expectTimeToolNames(childSeen);
    expect(JSON.stringify(childSeen.prompts[1])).toContain(TIMEZONE);
  });
});
