import { describe, it, expect } from "vitest";
import { generateText, jsonSchema, tool, type ModelMessage } from "ai";
import { CLEARED_TOOL_RESULT_MARKER } from "@platypus/schemas";
import type { LanguageModelV3CallOptions } from "@ai-sdk/provider";
import { MockLanguageModelV3 } from "ai/test";
import { createOverflowRecovery } from "./context-overflow-recovery.ts";
import { buildModelInvocation } from "./run-plan.ts";
import { TEST_USAGE_MODEL } from "./run-plan.test-fixtures.ts";
import { oversizedJpeg } from "../services/image.test-fixtures.ts";
import { decodeImageBytes } from "../services/image-reduction.ts";
import {
  capToolResult,
  capModelToolResults,
  MAX_TOOL_RESULT_CHARS,
  normalizeToolResults,
} from "../services/tool-result.ts";

const USAGE = {
  inputTokens: {
    total: 1,
    noCache: 1,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

const BUDGET = 128;
const OVERSIZED = `${"x".repeat(BUDGET + 50)}TAIL`;

const twoToolModel = (prompts: LanguageModelV3CallOptions["prompt"][]) => {
  let step = 0;
  return new MockLanguageModelV3({
    doGenerate: (options) => {
      prompts.push(options.prompt);
      step++;
      return Promise.resolve(
        step === 1
          ? {
              content: [
                {
                  type: "tool-call" as const,
                  toolCallId: "mcp1",
                  toolName: "mcp_fetch",
                  input: "{}",
                },
                {
                  type: "tool-call" as const,
                  toolCallId: "core1",
                  toolName: "loadSkill",
                  input: "{}",
                },
              ],
              finishReason: { unified: "tool-calls" as const, raw: "tool" },
              usage: USAGE,
              warnings: [],
            }
          : {
              content: [{ type: "text" as const, text: "done" }],
              finishReason: { unified: "stop" as const, raw: "stop" },
              usage: USAGE,
              warnings: [],
            },
      );
    },
  });
};

const toolOutputs = (prompt: LanguageModelV3CallOptions["prompt"]) =>
  Object.fromEntries(
    prompt
      .flatMap((m) => (m.role === "tool" ? m.content : []))
      .flatMap((p) =>
        p.type === "tool-result" ? [[p.toolCallId, p.output] as const] : [],
      ),
  );

const noInput = jsonSchema<Record<string, never>>({ type: "object" });

describe("tool result size cap", () => {
  it("reduces a native tool-result image before provider-specific processing", async () => {
    const original = await oversizedJpeg();
    const originalFile = {
      type: "file" as const,
      mediaType: "image/jpeg",
      data: { type: "data" as const, data: original },
    };
    const messages: ModelMessage[] = [
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "image",
            toolName: "view",
            output: {
              type: "content",
              value: [originalFile],
            },
          },
        ],
      },
    ];

    const [message] = await capModelToolResults(messages, BUDGET);
    if (message.role !== "tool") throw new Error("Expected a tool message");
    const result = message.content[0];
    if (result.type !== "tool-result" || result.output.type !== "content")
      throw new Error("Expected a tool result");
    const image = result.output.value[0];
    expect(image).toMatchObject({ type: "file", mediaType: "image/jpeg" });
    const bytes = "data" in image ? decodeImageBytes(image.data) : null;
    if (!bytes) throw new Error("Expected image bytes");
    expect(bytes.length).toBeLessThan(original.length);
    const sharp = (await import("sharp")).default;
    await expect(sharp(bytes).toBuffer()).resolves.toBeDefined();
  });
  it("caps replayed image results with large number arrays and many objects within the budget", async () => {
    const budget = BUDGET;
    const image = {
      type: "image" as const,
      data: "aGVsbG8=",
      mimeType: "image/png",
    };
    const messages: ModelMessage[] = [
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "numbers",
            toolName: "view",
            output: {
              type: "json",
              value: {
                content: [
                  image,
                  ...Array.from({ length: 20_000 }, (_, index) => index),
                ],
              },
            },
          },
          {
            type: "tool-result",
            toolCallId: "objects",
            toolName: "view",
            output: {
              type: "json",
              value: {
                content: [image],
                items: Array.from({ length: 10_000 }, (_, index) => ({
                  id: index,
                  label: `item-${index}`,
                })),
              },
            },
          },
        ],
      },
    ];

    const [message] = await capModelToolResults(messages, budget);
    if (message.role !== "tool") throw new Error("Expected a tool message");
    for (const result of message.content) {
      if (result.type !== "tool-result" || result.output.type !== "json") {
        throw new Error("Expected a json tool result");
      }
      const value = result.output.value as { content: unknown[] };
      expect(value.content[0]).toMatchObject(image);
      const withoutImageBytes = JSON.stringify(
        result.output.value,
        (key, v: unknown) => (key === "data" ? "" : v),
      );
      expect(withoutImageBytes.length).toBeLessThanOrEqual(budget);
    }
  });

  it("adds one bounded notice for a multipart result with many omitted text parts", async () => {
    const messages: ModelMessage[] = [
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "multipart",
            toolName: "read",
            output: {
              type: "content",
              value: Array.from({ length: 100 }, () => ({
                type: "text",
                text: OVERSIZED,
              })),
            },
          },
        ],
      },
    ];

    const capped = JSON.stringify(await capModelToolResults(messages, BUDGET));

    expect(capped.match(/\[truncated:/g)).toHaveLength(1);
    expect(capped.length).toBeLessThan(BUDGET + 400);
    expect(capped).not.toContain("TAIL");
  });

  it("keeps multipart tool content fences and notice within the budget for backticks and tildes", async () => {
    const budget = 50_000;
    const textPart = {
      type: "text" as const,
      text: `${"`".repeat(25_000)}${"~".repeat(25_000)}TAIL`,
    };
    const messages: ModelMessage[] = [
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "multipart-ticks",
            toolName: "read",
            output: {
              type: "content",
              value: [textPart],
            },
          },
        ],
      },
    ];

    const [msg] = await capModelToolResults(messages, budget);
    if (msg.role !== "tool") throw new Error("Expected tool message");
    const result = msg.content[0];
    if (result.type !== "tool-result" || result.output.type !== "content") {
      throw new Error("Expected content output");
    }
    const totalText = result.output.value
      .map((part) => ("text" in part ? part.text : ""))
      .join("");
    expect(totalText.length).toBeLessThanOrEqual(budget);
    expect(totalText).toContain("[truncated: tool result content;");
    expect(totalText).not.toContain("TAIL");
  });

  it("budgets omitted-image notices alongside text parts in multipart tool results", async () => {
    const budget = 200;
    const textPart = {
      type: "text" as const,
      text: "a".repeat(budget),
    };
    const oversizedImagePart = {
      type: "file" as const,
      mediaType: "image/jpeg",
      data: { type: "data" as const, data: Buffer.alloc(6 * 1024 * 1024) },
    };

    const messages: ModelMessage[] = [
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "multipart-omitted-img",
            toolName: "view",
            output: {
              type: "content",
              value: [textPart, oversizedImagePart],
            },
          },
        ],
      },
    ];

    const [msg] = await capModelToolResults(messages, budget);
    if (msg.role !== "tool") throw new Error("Expected tool message");
    const result = msg.content[0];
    if (result.type !== "tool-result" || result.output.type !== "content") {
      throw new Error("Expected content output");
    }
    const totalText = result.output.value
      .map((part) => ("text" in part ? part.text : ""))
      .join("");
    expect(totalText).toContain("[Tool result image omitted:");
    expect(totalText).toContain("[truncated: tool result content;");
    expect(totalText.length).toBeLessThanOrEqual(budget);
  });
  it("uses the model budget for plain and streaming results before the next step", async () => {
    const prompts: LanguageModelV3CallOptions["prompt"][] = [];
    const tools = {
      ...normalizeToolResults({
        mcp_fetch: tool({
          inputSchema: noInput,
          execute: () =>
            Promise.resolve({ content: [{ type: "text", text: OVERSIZED }] }),
        }),
      }),
      loadSkill: tool({
        inputSchema: noInput,
        execute: async function* () {
          yield await Promise.resolve(OVERSIZED);
        },
      }),
    };
    const result = await generateText({
      ...buildModelInvocation(
        {
          model: twoToolModel(prompts),
          usageModel: TEST_USAGE_MODEL,
          tools,
          maxSteps: 5,
          textBudgetChars: BUDGET,
        },
        {
          abortSignal: new AbortController().signal,
          overflowRecovery: createOverflowRecovery(),
        },
      ),
      prompt: "go",
    });

    const sent = toolOutputs(prompts[1] ?? []);
    expect(sent.mcp1.type).toBe("json");
    expect(JSON.stringify(sent.mcp1)).toContain("[truncated:");
    expect(sent.core1.type).toBe("text");
    if (sent.core1.type !== "text") throw new Error("Expected text output");
    expect(sent.core1.value).toMatch(
      new RegExp(
        `\\[truncated: tool result; kept \\d+ of ${OVERSIZED.length} characters\\]$`,
      ),
    );
    expect(sent.core1.value.length).toBeLessThanOrEqual(BUDGET);
    expect(JSON.stringify(sent)).not.toContain("TAIL");

    const reported = Object.fromEntries(
      (result.steps[0]?.toolResults ?? []).map((r) => [r.toolCallId, r.output]),
    );
    expect(JSON.stringify(reported)).not.toContain("TAIL");
  });

  it("bounds Skill results on replay and clears old results without a declared Context window", async () => {
    const { prepareStep } = buildModelInvocation(
      {
        model: "test/model",
        usageModel: TEST_USAGE_MODEL,
        tools: {},
        maxSteps: 5,
        textBudgetChars: BUDGET,
      },
      {
        abortSignal: new AbortController().signal,
        overflowRecovery: createOverflowRecovery(),
      },
    );
    const messages: ModelMessage[] = [
      {
        role: "tool",
        content: Array.from({ length: 20 }, (_, index) => ({
          type: "tool-result" as const,
          toolCallId: `skill-${index}`,
          toolName: "loadSkill",
          output: { type: "json" as const, value: { body: OVERSIZED } },
        })),
      },
    ];
    const sent = await prepareStep({ steps: [], stepNumber: 0, messages });
    const toolMessage = sent.messages[0];
    if (toolMessage.role !== "tool") throw new Error("Expected tool results");
    expect(toolMessage.content[0]).toMatchObject({
      output: { value: CLEARED_TOOL_RESULT_MARKER },
    });
    expect(JSON.stringify(toolMessage.content.at(-1))).toContain("[truncated:");
    expect(JSON.stringify(sent.messages)).not.toContain("TAIL");
    expect(JSON.stringify(messages)).toContain("TAIL");
  });

  it("leaves a result within the cap as it was", async () => {
    const prompts: LanguageModelV3CallOptions["prompt"][] = [];
    const tools = {
      mcp_fetch: tool({ inputSchema: noInput, execute: () => ({ ok: true }) }),
      loadSkill: tool({ inputSchema: noInput, execute: () => "small" }),
    };
    await generateText({
      ...buildModelInvocation(
        {
          model: twoToolModel(prompts),
          usageModel: TEST_USAGE_MODEL,
          tools,
          maxSteps: 5,
        },
        {
          abortSignal: new AbortController().signal,
          overflowRecovery: createOverflowRecovery(),
        },
      ),
      prompt: "go",
    });
    const outputs = (prompts[1] ?? [])
      .flatMap((m) => (m.role === "tool" ? m.content : []))
      .flatMap((p) => (p.type === "tool-result" ? [p.output] : []));
    expect(outputs).toEqual([
      { type: "json", value: { ok: true } },
      { type: "text", value: "small" },
    ]);
  });

  it("never splits a surrogate pair at the cut", async () => {
    const total = MAX_TOOL_RESULT_CHARS + 200;
    const sample = (await capToolResult("x".repeat(total), "t")) as string;
    const kept = Number(/kept (\d+) of/.exec(sample)?.[1]);
    expect(kept).toBeGreaterThan(0);

    const text = `${"x".repeat(kept - 1)}🦆${"t".repeat(total - kept - 1)}`;
    const cut = (await capToolResult(text, "t")) as string;
    expect(cut.length).toBeLessThanOrEqual(MAX_TOOL_RESULT_CHARS);
    expect(cut).toContain(`${"x".repeat(kept - 1)}\n\x60\x60\x60`);
    expect(cut).not.toContain("\uD83E");
  });
});
