import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import { resetMockDb, seedDb } from "../test-utils.ts";
import type { PlatypusUIMessage } from "../types.ts";
import { getStorage } from "../storage/index.ts";
import { useTempDiskStorage } from "../storage/temp-disk.test-fixtures.ts";
import { tinyPng } from "./image.test-fixtures.ts";
import { buildTestPdf } from "./file-extraction.test-fixtures.ts";
import { makeProviderRow } from "./provider-row.test-fixtures.ts";
import {
  afterTurn,
  beforeTurn,
  compactTranscript,
  takeTranscriptSummary,
  type AgentSessionSummaryRow,
} from "./agent-session-summary.ts";

const { mockOpenProvider } = vi.hoisted(() => ({
  mockOpenProvider: vi.fn(),
}));

vi.mock("./provider.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./provider.ts")>();
  return { ...actual, openProvider: mockOpenProvider };
});

const USAGE = {
  inputTokens: {
    total: 120,
    noCache: 120,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 40, text: 40, reasoning: undefined },
};

type PromptPart = {
  type: string;
  text?: string;
  mediaType?: string;
  filename?: string;
  data?: unknown;
};

type PromptMessage = {
  role: string;
  content: string | readonly PromptPart[];
};

const partsOf = (message: PromptMessage): readonly PromptPart[] =>
  typeof message.content === "string" ? [] : message.content;

const userPartsOf = (prompt: readonly PromptMessage[]): PromptPart[] =>
  prompt
    .filter((message) => message.role === "user")
    .flatMap((message) => [...partsOf(message)]);

const promptText = (prompt: readonly PromptMessage[]): string =>
  prompt
    .flatMap((message) => (message.role === "user" ? partsOf(message) : []))
    .flatMap((part) =>
      part.type === "text" && part.text !== undefined ? [part.text] : [],
    )
    .join("\n");

const systemText = (prompt: readonly PromptMessage[]): string =>
  prompt
    .filter((message) => message.role === "system")
    .map((message) =>
      typeof message.content === "string" ? message.content : "",
    )
    .join("\n");

const summaryModel = (prompts: PromptMessage[][], text = "The summary.") =>
  new MockLanguageModelV3({
    doGenerate: (options) => {
      prompts.push(options.prompt);
      return Promise.resolve({
        content: [{ type: "text" as const, text }],
        finishReason: { unified: "stop" as const, raw: "stop" },
        usage: USAGE,
        warnings: [],
      });
    },
  });

const user = (id: string, text = id): PlatypusUIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});

const assistant = (id: string): PlatypusUIMessage => ({
  id,
  role: "assistant",
  parts: [{ type: "text", text: `reply ${id}` }],
});

const fiveTurns = (): PlatypusUIMessage[] => [
  user("u1"),
  assistant("a1"),
  user("u2"),
  assistant("a2"),
  user("u3"),
  assistant("a3"),
  user("u4"),
  assistant("a4"),
  user("u5"),
  assistant("a5"),
];

const sixTurns = (): PlatypusUIMessage[] => [
  user("u1"),
  assistant("a1"),
  user("u2"),
  assistant("a2"),
  user("u3"),
  assistant("a3"),
  user("u4"),
  assistant("a4"),
  user("u5"),
  assistant("a5"),
  user("u6"),
  assistant("a6"),
];

const withReading = (
  path: PlatypusUIMessage[],
  inputTokens: number,
): PlatypusUIMessage[] => {
  const last = path[path.length - 1];
  path[path.length - 1] = {
    ...last,
    metadata: { contextOccupancy: { inputTokens, outputTokens: 100 } },
  };
  return path;
};

const withFileOnMessage = (
  path: PlatypusUIMessage[],
  index: number,
  file: { url: string; filename: string; mediaType: string },
): PlatypusUIMessage[] => {
  const message = path[index];
  path[index] = {
    ...message,
    parts: [
      ...message.parts,
      {
        type: "file",
        url: file.url,
        filename: file.filename,
        mediaType: file.mediaType,
      },
    ],
  };
  return path;
};

const seedWorld = (passthroughFileTypes: string[] = []) =>
  seedDb({
    agent_session_summary: [],
    agent: [
      {
        id: "agent-1",
        workspaceId: "ws-1",
        organizationId: null,
        providerId: "p1",
        modelId: "m1",
      },
    ],
    provider: [
      makeProviderRow({
        id: "p1",
        organizationId: "org-1",
        modelIds: [{ id: "m1", passthroughFileTypes }],
      }),
    ],
    attachment: [
      {
        id: "att-p1",
        workspaceId: "ws-1",
        resourceType: "provider",
        resourceId: "p1",
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
    ],
  });

const storeFile = async (
  sessionId: string,
  keySuffix: string,
  data: Buffer | string,
  mediaType: string,
): Promise<{ key: string; url: string }> => {
  const key = `org-1/ws-1/${sessionId}/${keySuffix}`;
  await getStorage().put(
    key,
    typeof data === "string" ? Buffer.from(data, "utf8") : data,
    mediaType,
  );
  return { key, url: `storage://${key}` };
};

useTempDiskStorage();

beforeEach(() => {
  resetMockDb();
  mockOpenProvider.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("summary file parts and Sandbox uploads", () => {
  it("summarises /compact with a stored image sent natively", async () => {
    const fake = seedWorld(["image/png"]);
    const prompts: PromptMessage[][] = [];
    const model = summaryModel(prompts);
    mockOpenProvider.mockReturnValue({ languageModel: () => model });
    const image = await tinyPng();
    const stored = await storeFile(
      "chat-compact",
      "u1/1-photo.png",
      image,
      "image/png",
    );
    const path = withFileOnMessage(fiveTurns(), 0, {
      url: stored.url,
      filename: "photo.png",
      mediaType: "image/png",
    });

    const row = await compactTranscript({
      agentSessionId: "chat-compact",
      orgId: "org-1",
      workspaceId: "ws-1",
      source: { agentId: "agent-1" },
      path,
    });

    expect(row).toBeDefined();
    expect(fake.tables.agent_session_summary).toHaveLength(1);
    expect(prompts).toHaveLength(1);
    const filePart = userPartsOf(prompts[0]).find(
      (part) => part.type === "file",
    );
    expect(filePart).toMatchObject({
      type: "file",
      mediaType: "image/png",
      filename: "photo.png",
      data: image.toString("base64"),
    });
  });

  it("summarises before a Turn with a stored text file inlined", async () => {
    seedWorld([]);
    const prompts: PromptMessage[][] = [];
    const model = summaryModel(prompts);
    const stored = await storeFile(
      "chat-before",
      "u1/1-notes.txt",
      "hello from the file",
      "text/plain",
    );
    const path = withReading(
      withFileOnMessage(fiveTurns(), 0, {
        url: stored.url,
        filename: "notes.txt",
        mediaType: "text/plain",
      }),
      9_600,
    );

    const result = await beforeTurn({
      agentSessionId: "chat-before",
      orgId: "org-1",
      workspaceId: "ws-1",
      path,
      summaries: [],
      contextWindow: 10_000,
      model,
      modelId: "m1",
      passthroughFileTypes: [],
    });

    expect(result.backstopEngaged).toBe(true);
    expect(result.summaryId).toBeDefined();
    const text = promptText(prompts[0]);
    expect(text).toContain("[file: notes.txt]");
    expect(text).toContain("hello from the file");
    expect(userPartsOf(prompts[0]).some((part) => part.type === "file")).toBe(
      false,
    );
  });

  it("summarises after a Turn with a stored PDF extracted", async () => {
    const fake = seedWorld([]);
    const prompts: PromptMessage[][] = [];
    const model = summaryModel(prompts);
    mockOpenProvider.mockReturnValue({ languageModel: () => model });
    const stored = await storeFile(
      "chat-after",
      "u1/1-report.pdf",
      buildTestPdf(["Revenue is up"]),
      "application/pdf",
    );
    const path = withReading(
      withFileOnMessage(fiveTurns(), 0, {
        url: stored.url,
        filename: "report.pdf",
        mediaType: "application/pdf",
      }),
      8_100,
    );

    afterTurn({
      agentSessionId: "chat-after",
      orgId: "org-1",
      workspaceId: "ws-1",
      path,
      contextWindow: 10_000,
      source: { agentId: "agent-1" },
    });

    await vi.waitFor(() =>
      expect(fake.tables.agent_session_summary).toHaveLength(1),
    );
    const text = promptText(prompts[0]);
    expect(text).toContain("[extracted text from report.pdf]");
    expect(text).toContain("Revenue is up");
  });

  it("uses the summary model's own text budget for an inlined file", async () => {
    seedWorld([]);
    const prompts: PromptMessage[][] = [];
    const stored = await storeFile(
      "chat-1",
      "u1/1-notes.txt",
      "abcdefghij".repeat(20),
      "text/plain",
    );
    const path = withFileOnMessage(sixTurns(), 0, {
      url: stored.url,
      filename: "notes.txt",
      mediaType: "text/plain",
    });

    const row = await takeTranscriptSummary({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      model: {
        model: summaryModel(prompts),
        modelId: "openai:gpt",
        passthroughFileTypes: [],
        textBudgetChars: 120,
      },
      path,
      triggeredFromOccupancy: 8_200,
      previousSummary: undefined,
      readingSummaryId: undefined,
    });

    expect(row).toBeDefined();
    const text = promptText(prompts[0]);
    expect(text).toContain("[file: notes.txt]");
    expect(text).toMatch(/\[file truncated: first \d+ of 200 characters\]/);
  });

  it("uses the placeholder for a file type the model cannot read", async () => {
    seedWorld([]);
    const prompts: PromptMessage[][] = [];
    const stored = await storeFile(
      "chat-1",
      "u1/1-bundle.zip",
      Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]),
      "application/zip",
    );
    const path = withFileOnMessage(sixTurns(), 0, {
      url: stored.url,
      filename: "bundle.zip",
      mediaType: "application/zip",
    });

    const row = await takeTranscriptSummary({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      model: {
        model: summaryModel(prompts),
        modelId: "openai:gpt",
        passthroughFileTypes: [],
      },
      path,
      triggeredFromOccupancy: 8_200,
      previousSummary: undefined,
      readingSummaryId: undefined,
    });

    expect(row).toBeDefined();
    expect(promptText(prompts[0])).toContain(
      "[unsupported file omitted: bundle.zip]",
    );
  });

  it("uses the placeholder for a file missing from storage and still writes the summary", async () => {
    const fake = seedWorld([]);
    const prompts: PromptMessage[][] = [];
    const path = withFileOnMessage(sixTurns(), 0, {
      url: "storage://org-1/ws-1/chat-1/u1/1-missing.txt",
      filename: "missing.txt",
      mediaType: "text/plain",
    });

    const row = await takeTranscriptSummary({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      model: {
        model: summaryModel(prompts),
        modelId: "openai:gpt",
        passthroughFileTypes: [],
      },
      path,
      triggeredFromOccupancy: 8_200,
      previousSummary: undefined,
      readingSummaryId: undefined,
    });

    expect(row).toBeDefined();
    expect(fake.tables.agent_session_summary).toHaveLength(1);
    expect(promptText(prompts[0])).toContain("[file unavailable: missing.txt]");
  });

  it("reads and inlines a file nested in a steering message", async () => {
    seedWorld([]);
    const prompts: PromptMessage[][] = [];
    const stored = await storeFile(
      "chat-1",
      "u1/1-steer.txt",
      "steering file content",
      "text/plain",
    );
    const path = sixTurns();
    const anchored = path[1];
    path[1] = {
      ...anchored,
      parts: [
        { type: "text", text: "reply a1" },
        {
          type: "steering-message",
          id: "entry-1",
          parts: [
            { type: "text", text: "check this file" },
            {
              type: "file",
              url: stored.url,
              filename: "steer.txt",
              mediaType: "text/plain",
            },
          ],
        } as unknown as PlatypusUIMessage["parts"][number],
      ],
    };

    const row = await takeTranscriptSummary({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      model: {
        model: summaryModel(prompts),
        modelId: "openai:gpt",
        passthroughFileTypes: [],
      },
      path,
      triggeredFromOccupancy: 8_200,
      previousSummary: undefined,
      readingSummaryId: undefined,
    });

    expect(row).toBeDefined();
    const steeringUser = prompts[0].find(
      (message) =>
        message.role === "user" &&
        partsOf(message).some((part) => part.text === "check this file"),
    );
    expect(steeringUser).toBeDefined();
    const steeringText = partsOf(steeringUser!)
      .flatMap((part) => (part.type === "text" && part.text ? [part.text] : []))
      .join("\n");
    expect(steeringText).toContain("[file: steer.txt]");
    expect(steeringText).toContain("steering file content");
  });

  it("sends a normal message's Sandbox upload as the Turn's note", async () => {
    seedWorld([]);
    const prompts: PromptMessage[][] = [];
    const path = sixTurns();
    const first = path[0];
    path[0] = {
      ...first,
      parts: [
        ...first.parts,
        {
          type: "data-sandbox-upload",
          data: { path: "data.csv", size: 12 },
        },
      ],
    };

    const row = await takeTranscriptSummary({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      model: {
        model: summaryModel(prompts),
        modelId: "openai:gpt",
        passthroughFileTypes: [],
      },
      path,
      triggeredFromOccupancy: 8_200,
      previousSummary: undefined,
      readingSummaryId: undefined,
    });

    expect(row).toBeDefined();
    expect(promptText(prompts[0])).toContain(
      "User uploaded `data.csv` (12 B) to the Sandbox",
    );
  });

  it("sends a steering message's Sandbox upload as the Turn's note", async () => {
    seedWorld([]);
    const prompts: PromptMessage[][] = [];
    const path = sixTurns();
    const anchored = path[1];
    path[1] = {
      ...anchored,
      parts: [
        { type: "text", text: "reply a1" },
        {
          type: "steering-message",
          id: "entry-1",
          parts: [
            { type: "text", text: "look at the upload" },
            {
              type: "text",
              text: "User uploaded `data.csv` (12 B) to the Sandbox",
              sandboxUpload: { path: "data.csv", size: 12 },
            },
          ],
        } as unknown as PlatypusUIMessage["parts"][number],
      ],
    };

    const row = await takeTranscriptSummary({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      model: {
        model: summaryModel(prompts),
        modelId: "openai:gpt",
        passthroughFileTypes: [],
      },
      path,
      triggeredFromOccupancy: 8_200,
      previousSummary: undefined,
      readingSummaryId: undefined,
    });

    expect(row).toBeDefined();
    const steeringUser = prompts[0].find(
      (message) =>
        message.role === "user" &&
        partsOf(message).some((part) => part.text === "look at the upload"),
    );
    expect(steeringUser).toBeDefined();
    const steeringText = partsOf(steeringUser!)
      .flatMap((part) => (part.type === "text" && part.text ? [part.text] : []))
      .join("\n");
    expect(steeringText).toContain(
      "User uploaded `data.csv` (12 B) to the Sandbox",
    );
  });

  it("does not read a file from the kept tail from storage", async () => {
    seedWorld([]);
    const prompts: PromptMessage[][] = [];
    const covered = await storeFile(
      "chat-1",
      "u1/1-covered.txt",
      "covered file",
      "text/plain",
    );
    const tail = await storeFile(
      "chat-1",
      "u4/1-tail.txt",
      "tail file",
      "text/plain",
    );
    const path = sixTurns();
    withFileOnMessage(path, 0, {
      url: covered.url,
      filename: "covered.txt",
      mediaType: "text/plain",
    });
    withFileOnMessage(path, 6, {
      url: tail.url,
      filename: "tail.txt",
      mediaType: "text/plain",
    });
    const storage = getStorage();
    const getStream = vi.spyOn(storage, "getStream");

    const row = await takeTranscriptSummary({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      model: {
        model: summaryModel(prompts),
        modelId: "openai:gpt",
        passthroughFileTypes: [],
      },
      path,
      triggeredFromOccupancy: 8_200,
      previousSummary: undefined,
      readingSummaryId: undefined,
    });

    expect(row).toBeDefined();
    const keys = getStream.mock.calls.map(([key]) => key);
    expect(keys).toContain(covered.key);
    expect(keys).not.toContain(tail.key);
    expect(promptText(prompts[0])).toContain("covered file");
    expect(promptText(prompts[0])).not.toContain("tail file");
  });

  it("does not read a file already covered by the previous summary", async () => {
    seedWorld([]);
    const prompts: PromptMessage[][] = [];
    const old = await storeFile(
      "chat-1",
      "u1/1-old.txt",
      "old file",
      "text/plain",
    );
    const fresh = await storeFile(
      "chat-1",
      "u2/1-fresh.txt",
      "fresh file",
      "text/plain",
    );
    const path = sixTurns();
    withFileOnMessage(path, 0, {
      url: old.url,
      filename: "old.txt",
      mediaType: "text/plain",
    });
    withFileOnMessage(path, 2, {
      url: fresh.url,
      filename: "fresh.txt",
      mediaType: "text/plain",
    });
    const previousSummary: AgentSessionSummaryRow = {
      id: "sum-old",
      agentSessionId: "chat-1",
      anchorId: "a1",
      coveredIds: ["u1", "a1"],
      text: "Earlier summary.",
      stats: null,
      createdAt: new Date("2026-01-01T00:00:00Z"),
    };
    const storage = getStorage();
    const getStream = vi.spyOn(storage, "getStream");

    const row = await takeTranscriptSummary({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      model: {
        model: summaryModel(prompts),
        modelId: "openai:gpt",
        passthroughFileTypes: [],
      },
      path,
      triggeredFromOccupancy: 8_200,
      previousSummary,
      readingSummaryId: undefined,
    });

    expect(row).toBeDefined();
    const keys = getStream.mock.calls.map(([key]) => key);
    expect(keys).toContain(fresh.key);
    expect(keys).not.toContain(old.key);
    expect(promptText(prompts[0])).toContain("fresh file");
    expect(promptText(prompts[0])).not.toContain("old file");
  });

  it("tells the summary model to list attached and Sandbox-uploaded files", async () => {
    seedWorld([]);
    const prompts: PromptMessage[][] = [];

    await takeTranscriptSummary({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      model: {
        model: summaryModel(prompts),
        modelId: "openai:gpt",
        passthroughFileTypes: [],
      },
      path: sixTurns(),
      triggeredFromOccupancy: 8_200,
      previousSummary: undefined,
      readingSummaryId: undefined,
    });

    expect(systemText(prompts[0])).toContain(
      "List every file the user attached or uploaded to the Sandbox, by name (and path for a Sandbox upload), with the details from it that later answers depend on.",
    );
  });
});
