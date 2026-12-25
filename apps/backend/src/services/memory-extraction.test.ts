import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  dbError,
  renderSql,
  resetMockDb,
  seedDb,
  type FakeDb,
} from "../test-utils.ts";
import type { FakeDbOptions } from "../fake-db.ts";

const { mockGenerateText, mockOpenProvider, mockGenerateEmbedding } =
  vi.hoisted(() => ({
    mockGenerateText: vi.fn(),
    mockOpenProvider: vi.fn(),
    mockGenerateEmbedding: vi.fn(),
  }));

vi.mock("ai", () => ({ generateText: mockGenerateText }));
vi.mock("./provider.ts", async (importActual) => ({
  ...(await importActual<typeof import("./provider.ts")>()),
  openProvider: mockOpenProvider,
}));
vi.mock("./embedding.ts", () => ({ generateEmbedding: mockGenerateEmbedding }));

import {
  BATCH_DEADLINE_MS,
  processMemoryExtractionBatch,
  SUMMARY_TIMEOUT_MS,
} from "./memory-extraction.ts";
import { logger } from "../logger.ts";

const makeWorkspace = (overrides: Record<string, unknown> = {}) => ({
  id: "ws-1",
  organizationId: "org-1",
  ownerId: "u1",
  memoryExtractionProviderId: "p-extract",
  memoryEmbeddingProviderId: null,
  maxDailySummaries: 90,
  ...overrides,
});

type Message = { role: string; parts: { type: string; text: string }[] };

const exchange: Message[] = [
  { role: "user", parts: [{ type: "text", text: "hi" }] },
  { role: "assistant", parts: [{ type: "text", text: "hello" }] },
];

const makeAgentSession = (overrides: Record<string, unknown> = {}) => ({
  id: "chat-1",
  workspaceId: "ws-1",
  memoryExtractionStatus: "pending",
  lastMemoryProcessedAt: null,
  updatedAt: new Date(),
  messages: exchange,
  ...overrides,
});

const messageRow = (
  agentSessionId: string,
  message: Message,
  index: number,
) => ({
  agentSessionId,
  id: `${agentSessionId}:${index}`,
  parentId: index > 0 ? `${agentSessionId}:${index - 1}` : null,
  role: message.role,
  parts: message.parts,
  metadata: null,
  deletedAt: null,
  createdAt: new Date(index),
});

const seedWithMessages = (
  store: Record<string, Record<string, unknown>[]>,
  options: FakeDbOptions = {},
) =>
  seedDb(
    {
      ...store,
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a table no test seeded or wrote is absent
      agent_session: (store.agent_session ?? []).map(
        ({ messages, ...agentSession }) => ({
          ...agentSession,
          activeLeafId: (messages as Message[]).length
            ? `${agentSession.id as string}:${(messages as Message[]).length - 1}`
            : null,
        }),
      ),
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a table no test seeded or wrote is absent
      agent_session_message: (store.agent_session ?? []).flatMap(
        (agentSession) =>
          (agentSession.messages as Message[]).map((message, index) =>
            messageRow(agentSession.id as string, message, index),
          ),
      ),
    },
    options,
  );

const makeProvider = (overrides: Record<string, unknown> = {}) => ({
  id: "p-extract",
  organizationId: null,
  workspaceId: "ws-1",
  providerType: "OpenAI",
  apiKey: "sk-test",
  memoryExtractionModelId: "gpt-4o-mini",
  embeddingModelId: null,
  modelIds: [],
  ...overrides,
});

describe("processMemoryExtractionBatch", () => {
  const T0 = new Date("2026-09-01T12:00:00.000Z");
  const TODAY = "2026-09-01";

  let fake: FakeDb;

  const agentSessionRow = (id: string) => {
    const row = fake.tables.agent_session.find((c) => c.id === id);
    if (!row) throw new Error(`Session '${id}' was not seeded`);
    return row;
  };

  const summaryRows = () => fake.tables.memory_daily_summary;

  const seedExtracting = (
    overrides: {
      workspace?: Record<string, unknown>;
      providers?: Record<string, unknown>[];
      agentSession?: Record<string, unknown>;
    } = {},
    options: FakeDbOptions = {},
  ) =>
    seedWithMessages(
      {
        workspace: [makeWorkspace(overrides.workspace)],
        provider: overrides.providers ?? [makeProvider()],
        agent_session: [makeAgentSession(overrides.agentSession)],
      },
      options,
    );

  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    mockOpenProvider.mockReturnValue({
      languageModel: vi.fn(() => ({ id: "model" })),
    });
    mockGenerateText.mockResolvedValue({ text: "Updated summary" });
    mockGenerateEmbedding.mockResolvedValue([0.1]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("ignores a workspace with memory extraction turned off", async () => {
    fake = seedExtracting({ workspace: { memoryExtractionProviderId: null } });

    await processMemoryExtractionBatch();

    expect(mockGenerateText).not.toHaveBeenCalled();
    expect(agentSessionRow("chat-1").lastMemoryProcessedAt).toBeNull();
  });

  it("returns early when there are no sessions to process", async () => {
    seedWithMessages({
      workspace: [makeWorkspace()],
      provider: [makeProvider()],
    });

    await processMemoryExtractionBatch();

    expect(mockGenerateText).not.toHaveBeenCalled();
  });

  it("completes a session without a model call when its cursor already covers the active path", async () => {
    fake = seedWithMessages({
      workspace: [makeWorkspace()],
      provider: [makeProvider()],
      agent_session: [makeAgentSession({ memoryCursorId: "chat-1:1" })],
    });
    agentSessionRow("chat-1").activeLeafId = "chat-1:0";

    await processMemoryExtractionBatch();

    expect(mockGenerateText).not.toHaveBeenCalled();
    expect(agentSessionRow("chat-1")).toMatchObject({
      memoryExtractionStatus: "completed",
      memoryCursorId: "chat-1:0",
    });
  });

  it("calls the model and inserts a new daily summary when none exists", async () => {
    fake = seedExtracting();

    await processMemoryExtractionBatch();

    expect(mockGenerateText).toHaveBeenCalledTimes(1);
    expect(summaryRows()).toEqual([
      expect.objectContaining({
        userId: "u1",
        workspaceId: "ws-1",
        summaryDate: TODAY,
        summary: "Updated summary",
        embedding: null,
      }),
    ]);
    expect(agentSessionRow("chat-1")).toMatchObject({
      memoryExtractionStatus: "completed",
      memoryCursorId: "chat-1:1",
    });
  });

  it("updates today's existing summary instead of adding another", async () => {
    fake = seedWithMessages({
      workspace: [makeWorkspace()],
      provider: [makeProvider()],
      agent_session: [makeAgentSession()],
      memory_daily_summary: [
        {
          id: "existing-1",
          userId: "u1",
          workspaceId: "ws-1",
          summaryDate: TODAY,
          summary: "Old summary",
          embedding: null,
        },
      ],
    });

    await processMemoryExtractionBatch();

    expect(summaryRows()).toEqual([
      expect.objectContaining({
        id: "existing-1",
        summary: "Updated summary",
        embedding: null,
        updatedAt: expect.any(Date) as unknown,
      }),
    ]);
  });

  it("prunes the user's summaries in the workspace past the cap, newest kept", async () => {
    fake = seedExtracting({ workspace: { maxDailySummaries: 5 } });
    fake.execute.mockResolvedValue({ rowCount: 2 });

    await processMemoryExtractionBatch();

    const { sql: query, params } = renderSql(fake.execute.mock.calls[0][0]);
    expect(params).toEqual(["u1", "ws-1", 5]);
    expect(query).toMatch(/user_id = \$1\s+AND workspace_id = \$2/);
    expect(query).toMatch(/ORDER BY summary_date DESC\s+OFFSET \$3/);
    expect(logger.info).toHaveBeenCalledWith(
      "Pruned 2 old daily summaries for user u1 in workspace ws-1",
    );
  });

  it("saves the summary without an embedding when embedding generation fails", async () => {
    fake = seedExtracting({
      workspace: { memoryEmbeddingProviderId: "p-embed" },
      providers: [
        makeProvider(),
        makeProvider({ id: "p-embed", embeddingModelId: "embed-model" }),
      ],
    });
    mockGenerateEmbedding.mockRejectedValueOnce(new Error("embed down"));

    await processMemoryExtractionBatch();

    expect(summaryRows()).toEqual([
      expect.objectContaining({ summary: "Updated summary", embedding: null }),
    ]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ agentSessionId: "chat-1" }),
      "Failed to generate embedding for daily summary: embed down",
    );
    expect(agentSessionRow("chat-1").memoryExtractionStatus).toBe("completed");
  });

  it("marks the session failed when reading its messages throws", async () => {
    fake = seedWithMessages(
      {
        workspace: [makeWorkspace()],
        provider: [makeProvider()],
        agent_session: [makeAgentSession()],
      },
      {
        onQuery: (query) => {
          if (query.table === "agent_session_message") {
            throw dbError("08006", "db hiccup");
          }
        },
      },
    );

    await expect(processMemoryExtractionBatch()).resolves.toBeUndefined();

    expect(agentSessionRow("chat-1").memoryExtractionStatus).toBe("failed");
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ agentSessionId: "chat-1" }),
      "Error processing Session for memory extraction",
    );
  });

  it("logs and rethrows when the batch itself fails", async () => {
    const boom = dbError("08006", "db down");
    seedWithMessages(
      { workspace: [makeWorkspace()] },
      {
        onQuery: (query) => {
          if (query.table === "workspace") throw boom;
        },
      },
    );

    await expect(processMemoryExtractionBatch()).rejects.toBe(boom);
    expect(logger.error).toHaveBeenCalledWith(
      { error: boom },
      "Error in memory extraction batch",
    );
  });

  it("marks the session as failed when the LLM call throws", async () => {
    fake = seedExtracting();
    mockGenerateText.mockRejectedValueOnce(new Error("LLM down"));

    await processMemoryExtractionBatch();

    expect(summaryRows()).toEqual([]);
    expect(agentSessionRow("chat-1").memoryExtractionStatus).toBe("failed");
  });

  it("generates an embedding when an embedding provider is configured", async () => {
    const extractionProvider = makeProvider();
    const embeddingProvider = makeProvider({
      id: "p-embed",
      embeddingModelId: "text-embedding-3-small",
    });
    fake = seedWithMessages({
      workspace: [makeWorkspace({ memoryEmbeddingProviderId: "p-embed" })],
      provider: [extractionProvider, embeddingProvider],
      agent_session: [makeAgentSession()],
    });
    mockGenerateEmbedding.mockResolvedValue([0.1, 0.2, 0.3]);

    await processMemoryExtractionBatch();

    expect(mockGenerateEmbedding).toHaveBeenCalledWith(
      expect.objectContaining({ id: "p-embed" }),
      "text-embedding-3-small",
      "Updated summary",
      "chat-1",
    );
    expect(mockOpenProvider).toHaveBeenCalledWith(extractionProvider, {
      sessionId: "chat-1",
    });
    expect(summaryRows()).toEqual([
      expect.objectContaining({ embedding: [0.1, 0.2, 0.3] }),
    ]);
  });

  describe("Job settings (ADR-0045)", () => {
    const extractWith = async (provider: Record<string, unknown>) => {
      seedExtracting({ providers: [makeProvider(provider)] });
      await processMemoryExtractionBatch();
      expect(mockGenerateText).toHaveBeenCalledTimes(1);
      const [options] = mockGenerateText.mock.calls[0] as [
        Record<string, unknown>,
      ];
      return options;
    };

    const thinkingModel = {
      name: "local",
      apiMode: "chat",
      modelIds: [
        {
          id: "gpt-4o-mini",
          passthroughFileTypes: [],
          reasoning: {
            always: { chat_template_kwargs: { preserve_thinking: true } },
            thinking: {
              on: { chat_template_kwargs: { enable_thinking: true } },
              off: { chat_template_kwargs: { enable_thinking: false } },
            },
            default: { thinking: true },
          },
        },
      ],
    };

    it("sends only the built-in default with no Job settings, even on a mapped model", async () => {
      const options = await extractWith({
        ...thinkingModel,
        memoryExtractionModelSettings: null,
      });
      expect(options.temperature).toBe(0.3);
      expect(options).not.toHaveProperty("providerOptions");
      expect(options).not.toHaveProperty("reasoning");
    });

    it("lets a set Temperature beat the extraction default", async () => {
      const options = await extractWith({
        memoryExtractionModelSettings: { temperature: 0.9 },
      });
      expect(options.temperature).toBe(0.9);
    });

    it("puts Thinking off on the wire for a model with a Reasoning map", async () => {
      const options = await extractWith({
        ...thinkingModel,
        memoryExtractionModelSettings: { reasoningThinking: false },
      });
      expect(options.providerOptions).toEqual({
        local: {
          chat_template_kwargs: {
            preserve_thinking: true,
            enable_thinking: false,
          },
        },
      });
    });

    it("asks for no more than the extraction model's declared Max output tokens", async () => {
      const options = await extractWith({
        modelIds: [
          {
            id: "gpt-4o-mini",
            passthroughFileTypes: [],
            maxOutputTokens: 4_096,
          },
        ],
      });
      expect(options.maxOutputTokens).toBe(4_096);
    });
  });
});

describe("processMemoryExtractionBatch session selection", () => {
  const T0 = new Date("2026-09-01T12:00:00.000Z");
  const minutes = (n: number) => new Date(T0.getTime() + n * 60 * 1000);

  let fake: FakeDb;

  const seedAgentSessions = (...agentSessions: Record<string, unknown>[]) => {
    fake = seedWithMessages({
      workspace: [makeWorkspace()],
      provider: [makeProvider()],
      agent_session: agentSessions.map((c) =>
        makeAgentSession({ status: "succeeded", lastTurnAt: null, ...c }),
      ),
    });
  };

  const agentSessionRow = (id: string) =>
    fake.tables.agent_session.find((c) => c.id === id)!;

  const run = async () => {
    mockGenerateText.mockClear();
    await processMemoryExtractionBatch();
    return mockGenerateText.mock.calls.map(([options]) => {
      const { prompt } = options as { prompt: string };
      return /session:(\S+)/.exec(prompt)?.[1];
    });
  };

  const messagesFor = (id: string, exchanges = 1): Message[] =>
    Array.from({ length: exchanges }, (_, i): Message[] => [
      { role: "user", parts: [{ type: "text", text: `session:${id} q${i}` }] },
      { role: "assistant", parts: [{ type: "text", text: `a${i}` }] },
    ]).flat();

  const agentSession = (
    id: string,
    overrides: Record<string, unknown> = {},
  ) => ({
    id,
    messages: messagesFor(id),
    ...overrides,
  });

  const section = (tag: string, n = 0) => {
    const { prompt } = mockGenerateText.mock.calls[n][0] as { prompt: string };
    return new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(prompt)![1];
  };

  const padded = (messages: Message[], length: number): Message[] =>
    messages.map((m) => ({
      ...m,
      parts: m.parts.map((p) => ({ ...p, text: p.text.padEnd(length, "x") })),
    }));

  const declareWindow = (contextWindow: number) => {
    fake.tables.provider[0].modelIds = [
      { id: "gpt-4o-mini", passthroughFileTypes: [], contextWindow },
    ];
  };

  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    mockOpenProvider.mockReturnValue({
      languageModel: vi.fn(() => ({ id: "model" })),
    });
    mockGenerateText.mockResolvedValue({ text: "Updated summary" });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("selects a Session that has never been read", async () => {
    seedAgentSessions(agentSession("new"));

    expect(await run()).toEqual(["new"]);
    expect(agentSessionRow("new")).toMatchObject({
      memoryExtractionStatus: "completed",
      memoryCursorId: "new:1",
      lastMemoryProcessedAt: T0,
    });
  });

  it("selects a Session whose leaf has moved past its cursor", async () => {
    seedAgentSessions(
      agentSession("stale", {
        messages: messagesFor("stale", 2),
        memoryExtractionStatus: "completed",
        memoryCursorId: "stale:1",
      }),
    );

    expect(await run()).toEqual(["stale"]);
  });

  it("skips a Session whose leaf is its cursor, however recent its last turn", async () => {
    seedAgentSessions(
      agentSession("fresh", {
        memoryExtractionStatus: "completed",
        memoryCursorId: "fresh:1",
        lastMemoryProcessedAt: minutes(-30),
        lastTurnAt: minutes(-10),
      }),
      agentSession("empty", { messages: [] }),
    );

    expect(await run()).toEqual([]);
    expect(agentSessionRow("fresh")).toMatchObject({
      memoryExtractionStatus: "completed",
      lastMemoryProcessedAt: minutes(-30),
    });
    expect(agentSessionRow("empty").lastMemoryProcessedAt).toBeNull();
  });

  it("reads an A2A Session only while its endpoint extracts memories", async () => {
    seedAgentSessions(
      agentSession("ui"),
      agentSession("extracting", { a2aEndpointId: "ep-on" }),
      agentSession("not-extracting", { a2aEndpointId: "ep-off" }),
      agentSession("endpoint-deleted", { a2aEndpointId: "ep-gone" }),
    );
    fake.tables.a2a_endpoint = [
      { id: "ep-on", extractMemories: true },
      { id: "ep-off", extractMemories: false },
    ];

    expect((await run()).sort()).toEqual(["extracting", "ui"]);
  });

  it("reads a Trigger run's Session only while its Trigger extracts memories", async () => {
    seedAgentSessions(
      agentSession("ui"),
      agentSession("extracting", { triggerRunId: "run-on" }),
      agentSession("not-extracting", { triggerRunId: "run-off" }),
    );
    fake.tables.trigger_run = [
      { id: "run-on", triggerId: "t-on" },
      { id: "run-off", triggerId: "t-off" },
    ];
    fake.tables.trigger = [
      { id: "t-on", extractMemories: true },
      { id: "t-off", extractMemories: false },
    ];

    expect((await run()).sort()).toEqual(["extracting", "ui"]);
  });

  it("skips a Session that is mid-turn", async () => {
    seedAgentSessions(
      agentSession("never-read", { status: "running" }),
      agentSession("new-turn", {
        status: "running",
        messages: messagesFor("new-turn", 2),
        memoryExtractionStatus: "completed",
        memoryCursorId: "new-turn:1",
      }),
    );

    expect(await run()).toEqual([]);
  });

  it("keeps the one-hour backoff for a failed Session", async () => {
    seedAgentSessions(
      agentSession("recent-fail", {
        memoryExtractionStatus: "failed",
        lastMemoryProcessedAt: minutes(-30),
      }),
      agentSession("old-fail", {
        memoryExtractionStatus: "failed",
        lastMemoryProcessedAt: minutes(-61),
      }),
      agentSession("old-fail-caught-up", {
        memoryExtractionStatus: "failed",
        memoryCursorId: "old-fail-caught-up:1",
        lastMemoryProcessedAt: minutes(-61),
      }),
    );

    expect(await run()).toEqual(["old-fail"]);
    for (const id of ["recent-fail", "old-fail-caught-up"]) {
      expect(agentSessionRow(id).memoryExtractionStatus).toBe("failed");
    }
    expect(agentSessionRow("old-fail-caught-up").lastMemoryProcessedAt).toEqual(
      minutes(-61),
    );
  });

  it("leaves the cursor where it was when the pass fails", async () => {
    seedAgentSessions(
      agentSession("flaky", {
        messages: messagesFor("flaky", 2),
        memoryCursorId: "flaky:1",
      }),
    );
    mockGenerateText.mockRejectedValueOnce(new Error("LLM down"));

    expect(await run()).toEqual(["flaky"]);
    expect(agentSessionRow("flaky")).toMatchObject({
      memoryExtractionStatus: "failed",
      memoryCursorId: "flaky:1",
    });

    vi.setSystemTime(minutes(61));
    expect(await run()).toEqual(["flaky"]);
    expect(section("new-messages")).toBe(
      "user: session:flaky q1\n\nassistant: a1",
    );
  });

  it("fails a Session whose model call outruns its deadline, and moves on to the next", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(T0);
    seedAgentSessions(agentSession("hung"), agentSession("next"));
    mockGenerateText.mockImplementationOnce(() => new Promise(() => {}));

    const batch = run();
    await vi.advanceTimersByTimeAsync(SUMMARY_TIMEOUT_MS);
    expect(await batch).toEqual(["hung", "next"]);
    expect(agentSessionRow("hung").memoryExtractionStatus).toBe("failed");
    expect(agentSessionRow("next").memoryExtractionStatus).toBe("completed");
    const [first] = mockGenerateText.mock.calls[0] as [
      { abortSignal: AbortSignal; maxOutputTokens: number; maxRetries: number },
    ];
    expect(first.abortSignal.aborted).toBe(true);
    expect(first.maxOutputTokens).toBeGreaterThan(0);
    expect(first.maxRetries).toBe(1);
  });

  it("fails a pass whose reply has no text, leaving the cursor", async () => {
    seedAgentSessions(
      agentSession("blank", {
        messages: messagesFor("blank", 2),
        memoryCursorId: "blank:1",
      }),
    );
    mockGenerateText.mockResolvedValueOnce({ text: "  " });

    expect(await run()).toEqual(["blank"]);
    expect(agentSessionRow("blank")).toMatchObject({
      memoryExtractionStatus: "failed",
      memoryCursorId: "blank:1",
    });
  });

  it("stops before the next Session once the batch passes its deadline", async () => {
    seedAgentSessions(agentSession("slow"), agentSession("left"));
    mockGenerateText.mockImplementationOnce(() => {
      vi.setSystemTime(new Date(T0.getTime() + BATCH_DEADLINE_MS));
      return Promise.resolve({ text: "Updated summary" });
    });

    expect(await run()).toEqual(["slow"]);
    expect(agentSessionRow("slow").memoryExtractionStatus).toBe("completed");
    expect(agentSessionRow("left").memoryExtractionStatus).toBe("pending");
  });

  it("fails a pass the model answers with nothing, leaving the cursor", async () => {
    seedAgentSessions(
      agentSession("mute", {
        messages: messagesFor("mute", 2),
        memoryCursorId: "mute:1",
      }),
    );
    mockGenerateText.mockResolvedValueOnce({ text: "  " });

    expect(await run()).toEqual(["mute"]);
    expect(agentSessionRow("mute")).toMatchObject({
      memoryExtractionStatus: "failed",
      memoryCursorId: "mute:1",
    });
  });

  it("sends only a new turn as new, with what came before as context", async () => {
    seedAgentSessions(
      agentSession("long", {
        messages: messagesFor("long", 2),
        memoryCursorId: "long:1",
      }),
    );

    expect(await run()).toEqual(["long"]);
    expect(section("new-messages")).toBe(
      "user: session:long q1\n\nassistant: a1",
    );
    expect(section("context")).toBe("user: session:long q0\n\nassistant: a0");
    expect(agentSessionRow("long").memoryCursorId).toBe("long:3");
  });

  it("counts a turn that lands during the pass as new on the next one", async () => {
    seedAgentSessions(agentSession("busy"));
    const [, , question, reply] = messagesFor("busy", 2);
    mockGenerateText.mockImplementationOnce(() => {
      fake.tables.agent_session_message.push(
        messageRow("busy", question, 2),
        messageRow("busy", reply, 3),
      );
      agentSessionRow("busy").activeLeafId = "busy:3";
      return Promise.resolve({ text: "Updated summary" });
    });

    expect(await run()).toEqual(["busy"]);
    expect(section("new-messages")).toBe(
      "user: session:busy q0\n\nassistant: a0",
    );
    expect(agentSessionRow("busy").memoryCursorId).toBe("busy:1");

    expect(await run()).toEqual(["busy"]);
    expect(section("new-messages")).toBe(
      "user: session:busy q1\n\nassistant: a1",
    );
    expect(agentSessionRow("busy").memoryCursorId).toBe("busy:3");
  });

  it("treats what follows the deepest shared message as new after a move to another Alternative", async () => {
    seedAgentSessions(
      agentSession("alt", {
        messages: messagesFor("alt", 2),
        memoryCursorId: "alt:3",
      }),
    );
    fake.tables.agent_session_message.push(
      { ...messageRow("alt", exchange[0], 4), parentId: "alt:1" },
      messageRow("alt", exchange[1], 5),
    );
    agentSessionRow("alt").activeLeafId = "alt:5";

    expect(await run()).toEqual(["alt"]);
    expect(section("context")).toBe("user: session:alt q0\n\nassistant: a0");
    expect(section("new-messages")).toBe("user: hi\n\nassistant: hello");
    expect(agentSessionRow("alt").memoryCursorId).toBe("alt:5");
  });

  it("walks back from a deleted cursor to the deepest message still on the Active path", async () => {
    seedAgentSessions(
      agentSession("del", {
        messages: messagesFor("del", 3),
        memoryCursorId: "del:3",
      }),
    );
    fake.tables.agent_session_message[3].deletedAt = new Date();

    expect(await run()).toEqual(["del"]);
    expect(section("context")).toBe(
      "user: session:del q0\n\nassistant: a0\n\nuser: session:del q1",
    );
    expect(section("new-messages")).toBe(
      "user: session:del q2\n\nassistant: a2",
    );
  });

  it("moves the cursor to the leaf without a model call when nothing is new", async () => {
    seedAgentSessions(
      agentSession("back", {
        messages: messagesFor("back", 2),
        memoryCursorId: "back:3",
      }),
    );
    agentSessionRow("back").activeLeafId = "back:1";

    expect(await run()).toEqual([]);
    expect(agentSessionRow("back")).toMatchObject({
      memoryExtractionStatus: "completed",
      memoryCursorId: "back:1",
    });
    expect(await run()).toEqual([]);
  });

  it("keeps context within a quarter of the budget, and the prompt within the budget", async () => {
    seedAgentSessions(
      agentSession("big", {
        messages: padded(messagesFor("big", 10), 1_000),
        memoryCursorId: "big:17",
      }),
    );
    declareWindow(16_384);

    expect(await run()).toEqual(["big"]);
    const { prompt } = mockGenerateText.mock.calls[0][0] as { prompt: string };
    expect(prompt.length).toBeLessThanOrEqual(32_768);
    const context = section("context");
    expect(context.length).toBeLessThanOrEqual(8_192);
    expect(context.length).toBeGreaterThan(7_000);
    expect(context).toMatch(/assistant: a8x+$/);
    expect(section("new-messages")).toMatch(
      /^user: session:big q9x+\n\nassistant: a9x+$/,
    );
  });

  it("makes no model call when the window leaves no room for input after the reply", async () => {
    seedAgentSessions(
      agentSession("tight", {
        messages: messagesFor("tight", 2),
        memoryCursorId: "tight:1",
      }),
    );
    const warn = vi.spyOn(logger, "warn");
    declareWindow(8_000);

    expect(await run()).toEqual([]);
    expect(agentSessionRow("tight")).toMatchObject({
      memoryExtractionStatus: "failed",
      memoryCursorId: "tight:1",
    });
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        agentSessionId: "tight",
        contextWindow: 8_000,
      }),
      expect.stringContaining("context window"),
    );
  });

  it("sizes the input by the room the reply leaves when that is the smaller share", async () => {
    seedAgentSessions(
      agentSession("reply", {
        messages: padded(messagesFor("reply", 6), 2_000),
      }),
    );
    declareWindow(12_288);

    expect(await run()).toEqual(["reply"]);
    const { prompt } = mockGenerateText.mock.calls[0][0] as { prompt: string };
    expect(prompt.length).toBeLessThanOrEqual(16_384);
  });

  it("budgets 32k tokens when the model declares no context window", async () => {
    seedAgentSessions(
      agentSession("wide", {
        messages: padded(messagesFor("wide", 2), 60_000),
      }),
    );

    expect(await run()).toEqual(["wide"]);
    const { prompt } = mockGenerateText.mock.calls[0][0] as { prompt: string };
    expect(prompt.length).toBeLessThanOrEqual(128_000);
    expect(agentSessionRow("wide").memoryCursorId).toBe("wide:1");
  });

  it("extracts new messages larger than the budget over several ticks, one chunk each", async () => {
    seedAgentSessions(
      agentSession("chunk", {
        messages: padded(messagesFor("chunk", 6), 4_000),
      }),
    );
    declareWindow(16_384);

    const extracted: string[] = [];
    let ticks = 0;
    while (ticks < 20 && (await run()).length) {
      ticks++;
      for (const line of section("new-messages").split("\n\n")) {
        extracted.push(/[qa]\d+/.exec(line)![0]);
      }
      expect(agentSessionRow("chunk").memoryCursorId).toBe(
        `chunk:${extracted.length - 1}`,
      );
    }

    expect(ticks).toBeGreaterThan(1);
    expect(ticks).toBeLessThan(20);
    expect(extracted).toEqual(
      [0, 1, 2, 3, 4, 5].flatMap((i) => [`q${i}`, `a${i}`]),
    );
  });

  it("cuts a message larger than the whole budget, marked and logged, and moves past it", async () => {
    seedAgentSessions(
      agentSession("cut", {
        messages: [
          ...padded(messagesFor("cut").slice(0, 1), 40_000),
          ...messagesFor("cut").slice(1),
        ],
      }),
    );
    declareWindow(16_384);

    expect(await run()).toEqual(["cut"]);
    const { prompt } = mockGenerateText.mock.calls[0][0] as { prompt: string };
    expect(prompt.length).toBeLessThanOrEqual(32_768);
    expect(section("new-messages")).toMatch(
      /^user: session:cut q0x+ \[truncated\]$/,
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ agentSessionId: "cut", messageId: "cut:0" }),
      expect.stringContaining("truncated"),
    );
    expect(agentSessionRow("cut").memoryCursorId).toBe("cut:0");

    await run();
    expect(section("new-messages")).toBe("assistant: a0");
    expect(agentSessionRow("cut").memoryCursorId).toBe("cut:1");
  });

  it("reads the Active path only, leaving Alternatives and deleted messages out", async () => {
    seedAgentSessions(agentSession("tree"));
    fake.tables.agent_session_message.push({
      ...messageRow("tree", exchange[0], 9),
      parentId: null,
      parts: [{ type: "text", text: "the edited-away question" }],
    });
    fake.tables.agent_session_message[0].parts = [
      { type: "text", text: "session:tree" },
      { type: "text", text: " kept" },
    ];
    fake.tables.agent_session_message.push({
      ...messageRow("tree", exchange[0], 2),
      parentId: "tree:1",
      parts: [{ type: "text", text: "the deleted question" }],
      deletedAt: new Date(),
    });

    expect(await run()).toEqual(["tree"]);
    const { prompt } = mockGenerateText.mock.calls[0][0] as { prompt: string };
    expect(prompt).toContain("session:tree kept");
    expect(prompt).not.toContain("edited-away");
    expect(prompt).not.toContain("deleted question");
  });

  it("makes no model call when every message is excluded", async () => {
    seedAgentSessions(agentSession("excluded"));
    for (const message of fake.tables.agent_session_message) {
      message.memoryExcluded = true;
    }

    expect(await run()).toEqual([]);
    expect(mockGenerateText).not.toHaveBeenCalled();
    expect(agentSessionRow("excluded")).toMatchObject({
      memoryExtractionStatus: "completed",
      memoryCursorId: "excluded:1",
    });
  });

  it("reads a new message while leaving excluded messages out of context and new input", async () => {
    seedAgentSessions(
      agentSession("partial", {
        messages: [
          {
            role: "user",
            parts: [{ type: "text", text: "session:partial old question" }],
          },
          {
            role: "assistant",
            parts: [{ type: "text", text: "old reply" }],
          },
          {
            role: "user",
            parts: [{ type: "text", text: "session:partial new question" }],
          },
          {
            role: "assistant",
            parts: [{ type: "text", text: "new reply" }],
          },
        ],
        memoryExtractionStatus: "completed",
        memoryCursorId: "partial:1",
      }),
    );
    for (const index of [0, 1]) {
      fake.tables.agent_session_message[index].memoryExcluded = true;
    }

    expect(await run()).toEqual(["partial"]);
    const { prompt } = mockGenerateText.mock.calls[0][0] as { prompt: string };
    expect(prompt).not.toContain("old question");
    expect(prompt).not.toContain("old reply");
    expect(section("context")).toBe("");
    expect(section("new-messages")).toBe(
      "user: session:partial new question\n\nassistant: new reply",
    );
    expect(agentSessionRow("partial").memoryCursorId).toBe("partial:3");
  });

  it("skips an excluded message sitting before a new one", async () => {
    seedAgentSessions(
      agentSession("gap", {
        messages: [
          {
            role: "user",
            parts: [{ type: "text", text: "session:gap excluded turn" }],
          },
          {
            role: "user",
            parts: [{ type: "text", text: "session:gap new turn" }],
          },
        ],
      }),
    );
    fake.tables.agent_session_message[0].memoryExcluded = true;

    expect(await run()).toEqual(["gap"]);
    const { prompt } = mockGenerateText.mock.calls[0][0] as { prompt: string };
    expect(prompt).not.toContain("excluded turn");
    expect(section("new-messages")).toBe("user: session:gap new turn");
  });
});

describe("processMemoryExtractionBatch provider visibility", () => {
  const shared = (overrides: Record<string, unknown> = {}) =>
    makeProvider({ organizationId: "org-1", workspaceId: null, ...overrides });

  const attached = (resourceId: string) => ({
    id: `att-${resourceId}`,
    workspaceId: "ws-1",
    resourceType: "provider",
    resourceId,
  });

  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
    mockOpenProvider.mockReturnValue({
      languageModel: vi.fn(() => ({ id: "model" })),
    });
    mockGenerateText.mockResolvedValue({ text: "Updated summary" });
    mockGenerateEmbedding.mockResolvedValue([0.1]);
  });

  it("extracts with a Shared Provider attached to the Workspace", async () => {
    seedWithMessages({
      workspace: [makeWorkspace()],
      provider: [shared()],
      attachment: [attached("p-extract")],
      agent_session: [makeAgentSession()],
    });

    await processMemoryExtractionBatch();

    expect(mockGenerateText).toHaveBeenCalledTimes(1);
  });

  it("skips a Workspace whose Shared extraction Provider is detached", async () => {
    const fake = seedWithMessages({
      workspace: [makeWorkspace()],
      provider: [shared()],
      agent_session: [makeAgentSession()],
    });

    await processMemoryExtractionBatch();

    expect(mockOpenProvider).not.toHaveBeenCalled();
    expect(mockGenerateText).not.toHaveBeenCalled();
    expect(fake.tables.agent_session[0].memoryExtractionStatus).toBe("pending");
  });

  it("extracts without embeddings when the Shared embedding Provider is detached", async () => {
    seedWithMessages({
      workspace: [makeWorkspace({ memoryEmbeddingProviderId: "p-embed" })],
      provider: [
        makeProvider(),
        shared({ id: "p-embed", embeddingModelId: "text-embedding-3-small" }),
      ],
      agent_session: [makeAgentSession()],
    });

    await processMemoryExtractionBatch();

    expect(mockGenerateText).toHaveBeenCalledTimes(1);
    expect(mockGenerateEmbedding).not.toHaveBeenCalled();
  });

  it("resolves every Workspace's Providers in a fixed number of queries", async () => {
    const extractWith = async (workspaceCount: number) => {
      const ids = Array.from(
        { length: workspaceCount },
        (_, index) => `ws-${index + 1}`,
      );
      const fake = seedWithMessages({
        workspace: ids.map((id) =>
          makeWorkspace({ id, memoryExtractionProviderId: `p-${id}` }),
        ),
        provider: ids.map((id) =>
          makeProvider({ id: `p-${id}`, workspaceId: id }),
        ),
        agent_session: ids.map((id) =>
          makeAgentSession({ id: `chat-${id}`, workspaceId: id }),
        ),
      });

      mockGenerateText.mockClear();
      await processMemoryExtractionBatch();

      expect(mockGenerateText).toHaveBeenCalledTimes(workspaceCount);
      return fake.queries.filter(
        (query) => query.table === "provider" || query.table === "attachment",
      ).length;
    };

    expect(await extractWith(1)).toBe(2);
    expect(await extractWith(3)).toBe(2);
  });

  it("resolves each Workspace's Provider visibility independently", async () => {
    const fake = seedWithMessages({
      workspace: [
        makeWorkspace({ id: "ws-1", memoryExtractionProviderId: "p-mine" }),
        makeWorkspace({ id: "ws-2", memoryExtractionProviderId: "p-shared" }),
        makeWorkspace({ id: "ws-3", memoryExtractionProviderId: "p-detached" }),
      ],
      provider: [
        makeProvider({ id: "p-mine", workspaceId: "ws-1" }),
        shared({ id: "p-shared" }),
        shared({ id: "p-detached" }),
      ],
      attachment: [
        {
          id: "att-p-shared",
          workspaceId: "ws-2",
          resourceType: "provider",
          resourceId: "p-shared",
        },
      ],
      agent_session: [
        makeAgentSession({ id: "chat-mine", workspaceId: "ws-1" }),
        makeAgentSession({ id: "chat-shared", workspaceId: "ws-2" }),
        makeAgentSession({ id: "chat-detached", workspaceId: "ws-3" }),
      ],
    });

    await processMemoryExtractionBatch();

    expect(mockGenerateText).toHaveBeenCalledTimes(2);
    expect(
      fake.tables.agent_session.find(
        (agentSession) => agentSession.id === "chat-detached",
      )?.memoryExtractionStatus,
    ).toBe("pending");
  });
});
