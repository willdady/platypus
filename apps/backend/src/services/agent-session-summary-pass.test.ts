import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dbError, resetMockDb, seedDb } from "../test-utils.ts";
import { APICallError } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import {
  CLEARED_TOOL_RESULT_MARKER,
  TRANSCRIPT_SUMMARY_MAX_OUTPUT_TOKENS,
} from "@platypus/schemas";
import { logger } from "../logger.ts";
import type { PlatypusUIMessage } from "../types.ts";
import {
  applyTranscriptSummary,
  registerTranscriptSummary,
  takeTranscriptSummary,
  TRANSCRIPT_SUMMARY_REQUEST,
  type AgentSessionSummaryRow,
} from "./agent-session-summary.ts";

const USAGE = {
  inputTokens: {
    total: 120,
    noCache: 120,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 40, text: 40, reasoning: undefined },
};

const user = (id: string, text = id): PlatypusUIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});

const assistant = (
  id: string,
  metadata?: PlatypusUIMessage["metadata"],
): PlatypusUIMessage => ({
  id,
  role: "assistant",
  parts: [{ type: "text", text: `reply ${id}` }],
  ...(metadata ? { metadata } : {}),
});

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

const seedSummaryTable = () => seedDb({ agent_session_summary: [] });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const summaryModel = (
  prompts: PromptMessage[][] = [],
  text = "The summary.",
  finishReason: "stop" | "length" = "stop",
) =>
  new MockLanguageModelV3({
    doGenerate: (options) => {
      prompts.push(options.prompt as unknown as PromptMessage[]);
      return Promise.resolve({
        content: [{ type: "text" as const, text }],
        finishReason: { unified: finishReason, raw: finishReason },
        usage: USAGE,
        warnings: [],
      });
    },
  });

type PromptMessage = {
  role: string;
  content: ReadonlyArray<{ type: string; text?: string }>;
};

const promptText = (prompt: readonly PromptMessage[]) =>
  prompt
    .flatMap((message) =>
      message.role === "user"
        ? message.content.flatMap((part) =>
            part.type === "text" && part.text !== undefined ? [part.text] : [],
          )
        : [],
    )
    .join("\n");

describe("takeTranscriptSummary", () => {
  beforeEach(() => {
    resetMockDb();
  });

  it("writes exactly one agent_session_summary row and no agent_session_message row", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-02-01T00:00:00Z"));
    const fake = seedSummaryTable();
    const row = await takeTranscriptSummary({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      model: {
        model: summaryModel(),
        modelId: "openai:gpt",
        passthroughFileTypes: [],
      },
      path: sixTurns(),
      triggeredFromOccupancy: 8_200,
      previousSummary: undefined,
      readingSummaryId: undefined,
    });

    expect(row).toMatchObject({
      agentSessionId: "chat-1",
      anchorId: "a2",
      coveredIds: ["u1", "a1", "u2", "a2"],
      text: "The summary.",
      stats: {
        modelId: "openai:gpt",
        inputTokens: 120,
        outputTokens: 40,
        triggeredFromOccupancy: 8_200,
      },
    });
    expect(row?.id).toMatch(/^sum_/);
    expect(row?.createdAt).toEqual(new Date("2026-02-01T00:00:00Z"));
    expect(fake.tables.agent_session_summary).toHaveLength(1);
    expect(
      fake.queries.filter(
        (query) =>
          query.table === "agent_session_message" &&
          (query.kind === "insert" ||
            query.kind === "update" ||
            query.kind === "delete"),
      ),
    ).toEqual([]);
  });

  it("writes the summary with the one model it was given and records it", async () => {
    seedSummaryTable();
    const prompts: PromptMessage[][] = [];
    const row = await takeTranscriptSummary({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      model: {
        model: summaryModel(prompts, "The agent model summary."),
        modelId: "agent-model",
        passthroughFileTypes: [],
      },
      path: sixTurns(),
      triggeredFromOccupancy: 8_200,
      previousSummary: undefined,
      readingSummaryId: undefined,
    });

    expect(row?.text).toBe("The agent model summary.");
    expect(row?.stats?.modelId).toBe("agent-model");
    expect(prompts).toHaveLength(1);
  });

  it("keeps one turn when the triggering reading was taken with a summary", async () => {
    seedSummaryTable();
    const row = await takeTranscriptSummary({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      model: {
        model: summaryModel(),
        modelId: "openai:gpt",
        passthroughFileTypes: [],
      },
      path: sixTurns(),
      triggeredFromOccupancy: 8_200,
      previousSummary: undefined,
      readingSummaryId: "sum-old",
    });
    expect(row?.anchorId).toBe("a5");
    expect(row?.coveredIds).toEqual([
      "u1",
      "a1",
      "u2",
      "a2",
      "u3",
      "a3",
      "u4",
      "a4",
      "u5",
      "a5",
    ]);
  });

  it("clears every clearable tool result in its input, however small", async () => {
    seedSummaryTable();
    const prompts: PromptMessage[][] = [];
    const path = sixTurns();
    const anchor = path[1];
    path[1] = {
      ...anchor,
      parts: [
        ...anchor.parts,
        {
          type: "tool-read_url",
          toolCallId: "t1",
          state: "output-available",
          input: {},
          output: "tiny",
        } as unknown as PlatypusUIMessage["parts"][number],
      ],
    };
    await takeTranscriptSummary({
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

    expect(JSON.stringify(prompts[0])).toContain(CLEARED_TOOL_RESULT_MARKER);
  });

  it("is incremental: the previous summary plus the messages after its anchor", async () => {
    seedSummaryTable();
    const prompts: PromptMessage[][] = [];
    const previous: AgentSessionSummaryRow = {
      id: "sum-old",
      agentSessionId: "chat-1",
      anchorId: "a1",
      coveredIds: ["u1", "a1"],
      text: "The earlier summary.",
      stats: null,
      createdAt: new Date(),
    };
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
      previousSummary: previous,
      readingSummaryId: "sum-old",
    });
    const sent = promptText(prompts[0] ?? []);
    expect(sent).toContain("The earlier summary.");
    expect(sent).toContain("u2");
    expect(sent).not.toContain("u1");
  });

  it("retries once with an earlier anchor on a context overflow", async () => {
    seedSummaryTable();
    const prompts: PromptMessage[][] = [];
    let call = 0;
    const model = new MockLanguageModelV3({
      doGenerate: (options) => {
        prompts.push(options.prompt as unknown as PromptMessage[]);
        call += 1;
        if (call === 1) {
          return Promise.reject(
            new APICallError({
              message: "prompt is too long: context length exceeded",
              statusCode: 400,
              url: "https://example.test/v1",
              requestBodyValues: {},
            }),
          );
        }
        return Promise.resolve({
          content: [{ type: "text" as const, text: "Retried summary." }],
          finishReason: { unified: "stop" as const, raw: "stop" },
          usage: USAGE,
          warnings: [],
        });
      },
    });
    const row = await takeTranscriptSummary({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      model: { model, modelId: "openai:gpt", passthroughFileTypes: [] },
      path: sixTurns(),
      triggeredFromOccupancy: 9_800,
      previousSummary: undefined,
      readingSummaryId: undefined,
    });
    expect(prompts).toHaveLength(2);
    expect(row?.anchorId).toBe("a1");
    expect(row?.coveredIds).toEqual(["u1", "a1"]);
  });

  const windowedModel = (prompts: PromptMessage[][], maxReplies: number) =>
    new MockLanguageModelV3({
      doGenerate: (options) => {
        const prompt = options.prompt as unknown as PromptMessage[];
        const replies = prompt.filter(({ role }) => role === "assistant");
        if (replies.length > maxReplies) {
          return Promise.reject(
            new APICallError({
              message: "prompt is too long",
              statusCode: 400,
              url: "https://example.test/v1",
              requestBodyValues: {},
            }),
          );
        }
        prompts.push(prompt);
        return Promise.resolve({
          content: [
            { type: "text" as const, text: `Summary ${prompts.length}.` },
          ],
          finishReason: { unified: "stop" as const, raw: "stop" },
          usage: USAGE,
          warnings: [],
        });
      },
    });

  it("folds a range several windows long, each piece building on the one before", async () => {
    const fake = seedSummaryTable();
    const prompts: PromptMessage[][] = [];
    const path = Array.from({ length: 13 }, (_, i) => [
      user(`u${i + 1}`),
      assistant(`a${i + 1}`),
    ]).flat();

    const row = await takeTranscriptSummary({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      model: {
        model: windowedModel(prompts, 3),
        modelId: "openai:gpt",
        passthroughFileTypes: [],
      },
      path,
      triggeredFromOccupancy: 9_800,
      previousSummary: undefined,
      readingSummaryId: "sum-old",
    });

    expect(row?.anchorId).toBe("a12");
    expect(row?.coveredIds).toEqual(path.slice(0, 24).map(({ id }) => id));
    expect(fake.tables.agent_session_summary).toHaveLength(prompts.length);
    const read = prompts.flatMap((prompt) =>
      promptText(prompt)
        .split("\n")
        .filter((line) => /^u\d+$/.test(line)),
    );
    expect(read).toEqual(Array.from({ length: 12 }, (_, i) => `u${i + 1}`));
    prompts.slice(1).forEach((prompt, i) => {
      expect(promptText(prompt)).toContain(`Summary ${i + 1}.`);
    });
  });

  describe("when a later folded piece fails after a piece was saved", () => {
    type LaterFailure = "model-error" | "blank" | "cut-off" | "storage-error";

    const PIECE_REPLIES = 3;

    const reply = (text: string, finishReason: "stop" | "length" = "stop") =>
      Promise.resolve({
        content: [{ type: "text" as const, text }],
        finishReason:
          finishReason === "stop"
            ? { unified: "stop" as const, raw: "stop" }
            : { unified: "length" as const, raw: "length" },
        usage: USAGE,
        warnings: [],
      });

    const laterReply = (later: LaterFailure) => {
      switch (later) {
        case "model-error":
          return Promise.reject(new Error("provider exploded"));
        case "blank":
          return reply(" ");
        case "cut-off":
          return reply("## Intent\nThe user wants to", "length");
        case "storage-error":
          return reply("Summary 2.");
      }
    };

    const thirteenTurns = (): PlatypusUIMessage[] =>
      Array.from({ length: 13 }, (_, i) => [
        user(`u${i + 1}`),
        assistant(`a${i + 1}`),
      ]).flat();

    const savedThenFailsModel = (later: LaterFailure) => {
      let savedPieces = 0;
      return new MockLanguageModelV3({
        doGenerate: (options) => {
          const prompt = options.prompt as unknown as PromptMessage[];
          const assistantReplies = prompt.filter(
            ({ role }) => role === "assistant",
          );
          // why: the first call covers more replies than a window holds, then folds into pieces that fit
          if (assistantReplies.length > PIECE_REPLIES) {
            return Promise.reject(
              new APICallError({
                message: "prompt is too long",
                statusCode: 400,
                url: "https://example.test/v1",
                requestBodyValues: {},
              }),
            );
          }
          if (savedPieces > 0) return laterReply(later);
          savedPieces += 1;
          return reply(`Summary ${savedPieces}.`);
        },
      });
    };

    const runFoldedFailure = async (later: LaterFailure) => {
      let inserts = 0;
      const failSecondInsert =
        later === "storage-error"
          ? {
              onInsert: (table: string) => {
                if (table !== "agent_session_summary") return;
                inserts += 1;
                if (inserts === 2) throw dbError();
              },
            }
          : undefined;
      const fake = seedDb(
        { agent_session_summary: [] },
        failSecondInsert ?? {},
      );
      const warn = vi.spyOn(logger, "warn").mockImplementation(() => logger);
      const error = vi.spyOn(logger, "error").mockImplementation(() => logger);
      const path = thirteenTurns();
      const row = await takeTranscriptSummary({
        agentSessionId: "chat-1",
        orgId: "org-1",
        workspaceId: "ws-1",
        model: {
          model: savedThenFailsModel(later),
          modelId: "openai:gpt",
          passthroughFileTypes: [],
        },
        path,
        triggeredFromOccupancy: 9_800,
        previousSummary: undefined,
        readingSummaryId: "sum-old",
      });
      return { fake, row, warn, error, path, inserts };
    };

    const expectSavedPieceReturnedAndUsable = ({
      fake,
      row,
      path,
    }: {
      fake: ReturnType<typeof seedDb>;
      row: AgentSessionSummaryRow | undefined;
      path: PlatypusUIMessage[];
    }) => {
      expect(row).toMatchObject({
        agentSessionId: "chat-1",
        anchorId: "a2",
        text: "Summary 1.",
      });
      expect(fake.tables.agent_session_summary).toEqual([
        expect.objectContaining({
          id: row?.id,
          anchorId: "a2",
          text: "Summary 1.",
        }),
      ]);
      const applied = applyTranscriptSummary(path, [row!]);
      expect(applied.summary).toBe(row);
      const firstPart = applied.messages[0].parts[0];
      expect(firstPart.type).toBe("text");
      if (firstPart.type !== "text") throw new Error("expected a text part");
      expect(firstPart.text).toContain("Summary 1.");
    };

    it("returns and uses the saved piece on a later model error", async () => {
      const result = await runFoldedFailure("model-error");
      expectSavedPieceReturnedAndUsable(result);
      expect(result.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          agentSessionId: "chat-1",
          error: expect.any(Error) as unknown,
        }),
        "Transcript summary failed; proceeding without one",
      );
    });

    it("returns and uses the saved piece when a later answer is blank", async () => {
      const result = await runFoldedFailure("blank");
      expectSavedPieceReturnedAndUsable(result);
      expect(result.warn).toHaveBeenCalledWith(
        { agentSessionId: "chat-1", finishReason: "stop" },
        "Transcript summary came back blank or cut off; proceeding without one",
      );
    });

    it("returns and uses the saved piece when a later answer is cut off", async () => {
      const result = await runFoldedFailure("cut-off");
      expectSavedPieceReturnedAndUsable(result);
      expect(result.warn).toHaveBeenCalledWith(
        { agentSessionId: "chat-1", finishReason: "length" },
        "Transcript summary came back blank or cut off; proceeding without one",
      );
    });

    it("returns and uses the saved piece when storing a later piece fails", async () => {
      const result = await runFoldedFailure("storage-error");
      expectSavedPieceReturnedAndUsable(result);
      expect(result.inserts).toBe(2);
      expect(result.error).toHaveBeenCalledWith(
        expect.objectContaining({
          agentSessionId: "chat-1",
          error: expect.any(Error) as unknown,
        }),
        "Error storing a transcript summary",
      );
      expect(result.warn).not.toHaveBeenCalledWith(
        expect.anything(),
        "Transcript summary failed; proceeding without one",
      );
    });
  });

  it("a second overflow is an ordinary failed summary: no row, no throw", async () => {
    const fake = seedSummaryTable();
    const model = new MockLanguageModelV3({
      doGenerate: () =>
        Promise.reject(
          new APICallError({
            message: "maximum context length exceeded",
            statusCode: 400,
            url: "https://example.test/v1",
            requestBodyValues: {},
          }),
        ),
    });
    const row = await takeTranscriptSummary({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      model: { model, modelId: "openai:gpt", passthroughFileTypes: [] },
      path: sixTurns(),
      triggeredFromOccupancy: 9_800,
      previousSummary: undefined,
      readingSummaryId: undefined,
    });
    expect(row).toBeUndefined();
    expect(fake.tables.agent_session_summary).toHaveLength(0);
  });

  it("a thrown model error is never fatal: logged, no row", async () => {
    seedSummaryTable();
    const model = new MockLanguageModelV3({
      doGenerate: () => Promise.reject(new Error("provider exploded")),
    });
    await expect(
      takeTranscriptSummary({
        agentSessionId: "chat-1",
        orgId: "org-1",
        workspaceId: "ws-1",
        model: { model, modelId: "openai:gpt", passthroughFileTypes: [] },
        path: sixTurns(),
        triggeredFromOccupancy: 8_200,
        previousSummary: undefined,
        readingSummaryId: undefined,
      }),
    ).resolves.toBeUndefined();
  });

  it("ends the model's input on a user request, never on the anchor's assistant message", async () => {
    seedSummaryTable();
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
    const last = prompts[0]?.at(-1);
    expect(last?.role).toBe("user");
    expect(last?.content[0]?.text).toBe(TRANSCRIPT_SUMMARY_REQUEST);
  });

  it("a blank reply is a failed summary: no row, no throw", async () => {
    const fake = seedSummaryTable();
    await expect(
      takeTranscriptSummary({
        agentSessionId: "chat-1",
        orgId: "org-1",
        workspaceId: "ws-1",
        model: {
          model: summaryModel([], " "),
          modelId: "openai:gpt",
          passthroughFileTypes: [],
        },
        path: sixTurns(),
        triggeredFromOccupancy: 8_200,
        previousSummary: undefined,
        readingSummaryId: undefined,
      }),
    ).resolves.toBeUndefined();
    expect(fake.tables.agent_session_summary).toHaveLength(0);
  });

  it("a Chat-model reply cut off at the output cap is a failed summary: no row, no throw", async () => {
    const fake = seedSummaryTable();
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => logger);
    await expect(
      takeTranscriptSummary({
        agentSessionId: "chat-1",
        orgId: "org-1",
        workspaceId: "ws-1",
        model: {
          model: summaryModel([], "## Intent\nThe user wants to", "length"),
          modelId: "openai:gpt",
          passthroughFileTypes: [],
        },
        path: sixTurns(),
        triggeredFromOccupancy: 8_200,
        previousSummary: undefined,
        readingSummaryId: undefined,
      }),
    ).resolves.toBeUndefined();
    expect(fake.tables.agent_session_summary).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ finishReason: "length" }),
      expect.stringContaining("cut off"),
    );
  });

  describe("the summary prompt", () => {
    const sentCall = async (instruction?: string, outputCeiling?: number) => {
      seedSummaryTable();
      const calls: { system: string; maxOutputTokens?: number }[] = [];
      await takeTranscriptSummary({
        agentSessionId: "chat-1",
        orgId: "org-1",
        workspaceId: "ws-1",
        model: {
          model: new MockLanguageModelV3({
            doGenerate: (options) => {
              const system = options.prompt.find(
                (message) => message.role === "system",
              );
              calls.push({
                system:
                  typeof system?.content === "string" ? system.content : "",
                maxOutputTokens: options.maxOutputTokens,
              });
              return Promise.resolve({
                content: [{ type: "text" as const, text: "The summary." }],
                finishReason: { unified: "stop" as const, raw: "stop" },
                usage: USAGE,
                warnings: [],
              });
            },
          }),
          modelId: "openai:gpt",
          passthroughFileTypes: [],
          ...(outputCeiling !== undefined ? { outputCeiling } : {}),
        },
        path: sixTurns(),
        triggeredFromOccupancy: 8_200,
        previousSummary: undefined,
        readingSummaryId: undefined,
        ...(instruction !== undefined ? { instruction } : {}),
      });
      expect(calls).toHaveLength(1);
      return calls[0];
    };

    it("asks for the eight required sections, in order, under fixed English headings", async () => {
      const { system } = await sentCall();
      const headings = system
        .split("\n")
        .filter((line) => line.startsWith("## "));
      expect(headings).toEqual([
        "## Intent",
        "## User requests",
        "## Key facts and decisions",
        "## Deliverables",
        "## Sources and tool findings",
        "## Corrections and dead ends",
        "## Open questions and things left to solve",
        "## Current state",
      ]);
      expect(system).not.toMatch(/next step/i);
      expect(system).not.toContain("600 words");
    });

    it("explains the pass's own input: the earlier summary, cleared results and the closing request", async () => {
      const { system } = await sentCall();
      expect(system).toContain('"[Summary so far]"');
      expect(system).toContain("cleared placeholders");
      expect(system).toContain(
        "The final message, which asks you to write the summary, is the instruction for this task",
      );
    });

    it("states the drop-when-answered and keep-when-open rule for carried-in requests", async () => {
      const { system } = await sentCall();
      const userRequests = system.slice(
        system.indexOf("## User requests"),
        system.indexOf("## Key facts and decisions"),
      );
      expect(userRequests).toContain("**Standing instructions.**");
      expect(userRequests).toContain("supersedes or contradicts");
      expect(userRequests).toContain(
        "whether they came from the earlier summary or from this conversation",
      );
      expect(userRequests).toContain("not fully answered stays word for word");
      expect(userRequests).toContain(
        "whether the earlier summary records it as answered or the newer messages answer it",
      );
      expect(userRequests).toContain("is dropped");
      expect(userRequests).toContain(
        "A request answered in this pass is dropped on the next pass, once the instructions it set are listed under Standing instructions",
      );
      expect(userRequests).toContain(
        "a request that is not fully answered moves to Open requests and stays word for word",
      );
      expect(system).not.toContain(
        "folded into the standing instructions on the next pass",
      );
      expect(system).not.toContain("may be shortened to the instructions");
      expect(system).not.toContain(
        "quoted verbatim once before it is compacted",
      );
    });

    it("keeps the this-pass rule: one verbatim bullet per counted message, closing with its answered status", async () => {
      const { system } = await sentCall();
      const userRequests = system.slice(
        system.indexOf("## User requests"),
        system.indexOf("## Key facts and decisions"),
      );
      expect(userRequests).toContain(
        "Count the user messages in the conversation itself",
      );
      expect(userRequests).toContain("Copy each of them verbatim");
      expect(userRequests).toContain(
        "There must be exactly one bullet per message you counted",
      );
      expect(userRequests).toContain(
        "each of those bullets ends with whether it was fully answered",
      );
      expect(userRequests).toContain(
        "Shorten only a message longer than about 300 characters",
      );
    });

    it("puts a steering instruction above the length guidance, and has no steering line without one", async () => {
      const steered = await sentCall("keep the API decisions");
      expect(steered.system).toContain(
        "The requester's instruction for this summary, which takes precedence over the length guidance above: keep the API decisions",
      );
      resetMockDb();
      const plain = await sentCall();
      expect(plain.system).not.toContain("requester's instruction");
    });

    it("sends the pass's own output cap when the model declares none", async () => {
      const { maxOutputTokens } = await sentCall();
      expect(maxOutputTokens).toBe(TRANSCRIPT_SUMMARY_MAX_OUTPUT_TOKENS);
      expect(TRANSCRIPT_SUMMARY_MAX_OUTPUT_TOKENS).toBe(8_192);
    });

    it("never asks for more than the model's declared output ceiling", async () => {
      const { maxOutputTokens } = await sentCall(undefined, 4_096);
      expect(maxOutputTokens).toBe(4_096);
    });
  });

  it("writes no summary when the path has no full tail to keep", async () => {
    const fake = seedSummaryTable();
    const row = await takeTranscriptSummary({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      model: {
        model: summaryModel(),
        modelId: "openai:gpt",
        passthroughFileTypes: [],
      },
      path: [user("u1"), assistant("a1"), user("u2"), assistant("a2")],
      triggeredFromOccupancy: 8_200,
      previousSummary: undefined,
      readingSummaryId: undefined,
    });
    expect(row).toBeUndefined();
    expect(fake.tables.agent_session_summary).toHaveLength(0);
  });
});

describe("the in-flight registry", () => {
  beforeEach(() => {
    resetMockDb();
  });

  it("joins a pass already in flight for the Session instead of starting a second", async () => {
    const first = Promise.withResolvers<AgentSessionSummaryRow | undefined>();
    const start = vi.fn(() => first.promise);
    const a = registerTranscriptSummary("chat-1", start);
    const b = registerTranscriptSummary("chat-1", start);
    expect(start).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    first.resolve(undefined);
    await a;
    const later = registerTranscriptSummary("chat-1", () =>
      Promise.resolve(undefined),
    );
    await expect(later).resolves.toBeUndefined();
  });

  it("records the pass in flight before start runs, so a caller reached from start joins it", async () => {
    const starts = vi.fn(() => Promise.resolve(undefined));
    let joined: Promise<AgentSessionSummaryRow | undefined> | undefined;
    const pass = registerTranscriptSummary("chat-1", () => {
      joined = registerTranscriptSummary("chat-1", starts);
      return Promise.resolve(undefined);
    });

    expect(joined).toBe(pass);
    await expect(pass).resolves.toBeUndefined();
    expect(starts).not.toHaveBeenCalled();
  });
  it("marks steering text as the User's in its source, in place, without changing what it covers", async () => {
    seedSummaryTable();
    const prompts: PromptMessage[][] = [];
    const path = sixTurns();
    const anchor = path[3];
    path[3] = {
      ...anchor,
      parts: [
        { type: "text", text: "before steer" },
        {
          type: "steering-message",
          id: "entry-1",
          parts: [{ type: "text", text: "steer words" }],
        } as unknown as PlatypusUIMessage["parts"][number],
        { type: "text", text: "after steer" },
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

    expect(row?.anchorId).toBe("a2");
    expect(row?.coveredIds).toEqual(["u1", "a1", "u2", "a2"]);
    const messages = prompts[0] ?? [];
    const indexOfUser = messages.findIndex(
      (message) =>
        message.role === "user" &&
        message.content.some((part) => part.text === "steer words"),
    );
    expect(indexOfUser).toBeGreaterThan(0);
    const before = messages[indexOfUser - 1];
    expect(before.role).toBe("assistant");
    expect(before.content.some((part) => part.text === "before steer")).toBe(
      true,
    );
    const after = messages[indexOfUser + 1];
    expect(after.role).toBe("assistant");
    expect(after.content.some((part) => part.text === "after steer")).toBe(
      true,
    );
  });

  it("shows a task result as the Agent's result in its source, in place", async () => {
    seedSummaryTable();
    const prompts: PromptMessage[][] = [];
    const path = sixTurns();
    const anchor = path[3];
    path[3] = {
      ...anchor,
      parts: [
        { type: "text", text: "before result" },
        {
          type: "data-task-result",
          id: "task_result_child-1",
          data: {
            agentSessionId: "child-1",
            agentName: "Child",
            outcome: "succeeded",
            text: "found it",
          },
        } as unknown as PlatypusUIMessage["parts"][number],
        { type: "text", text: "after result" },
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

    expect(row?.anchorId).toBe("a2");
    const messages = prompts[0] ?? [];
    const indexOfResult = messages.findIndex(
      (message) =>
        message.role === "assistant" &&
        message.content.some(
          (part) =>
            part.text?.includes(
              'Result from Agent "Child" (succeeded): found it',
            ) === true,
        ),
    );
    expect(indexOfResult).toBeGreaterThan(0);
    expect(
      messages.some(
        (message) =>
          message.role === "user" &&
          message.content.some(
            (part) => part.text?.includes('Result from Agent "Child"') === true,
          ),
      ),
    ).toBe(false);
    const before = messages[indexOfResult - 1];
    expect(before.role).toBe("assistant");
    expect(before.content.some((part) => part.text === "before result")).toBe(
      true,
    );
    const after = messages[indexOfResult + 1];
    expect(after.role).toBe("assistant");
    expect(after.content.some((part) => part.text === "after result")).toBe(
      true,
    );
  });
});
