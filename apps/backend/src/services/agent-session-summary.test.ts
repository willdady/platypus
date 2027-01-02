import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetMockDb, seedDb } from "../test-utils.ts";

const { mockGenerateText, mockResolveGenerationPlan } = vi.hoisted(() => ({
  mockGenerateText: vi.fn(),
  mockResolveGenerationPlan: vi.fn(),
}));
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return { ...actual, generateText: mockGenerateText };
});
vi.mock("../runs/agent-plan.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../runs/agent-plan.ts")>();
  return { ...actual, resolveGenerationPlan: mockResolveGenerationPlan };
});

import { convertToModelMessages } from "ai";
import { clearStaleToolResults } from "../runs/tool-result-clearing.ts";
import type { PlatypusUIMessage } from "../types.ts";
import type { ReasoningMap } from "@platypus/schemas";
import { makeProviderRow } from "./provider-row.test-fixtures.ts";
import {
  afterTurn,
  applyTranscriptSummary,
  beforeTurn,
  compactTranscript,
  isSummaryUsable,
  lastOccupancyReading,
  projectedOccupancyOf,
  registerTranscriptSummary,
  SUMMARY_PART_LABEL,
  summaryAnchorIndex,
  transcriptSummaryBackstopDue,
  transcriptSummaryDueAfterTurn,
  transcriptSummaryKeptTurns,
  TRANSCRIPT_SUMMARY_TIMEOUT_MS,
  type AgentSessionSummaryRow,
} from "./agent-session-summary.ts";

const user = (id: string, text = id): PlatypusUIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});

const assistant = (
  id: string,
  extras: PlatypusUIMessage["parts"] = [],
): PlatypusUIMessage => ({
  id,
  role: "assistant",
  parts: [{ type: "text", text: `reply ${id}` }, ...extras],
});

const skillPair = (name: string) => [
  {
    type: "tool-loadSkill" as const,
    toolCallId: `call-${name}`,
    state: "output-available" as const,
    input: { name },
    output: { name, body: `body of ${name}` },
  },
];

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

const summaryRow = (
  over: Partial<AgentSessionSummaryRow> &
    Pick<AgentSessionSummaryRow, "anchorId" | "coveredIds">,
): AgentSessionSummaryRow => ({
  id: over.anchorId + "-sum",
  agentSessionId: "chat-1",
  text: `summary to ${over.anchorId}`,
  stats: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  ...over,
});

describe("isSummaryUsable", () => {
  it("is usable when its covered ids are exactly the live path to the anchor", () => {
    const path = fiveTurns();
    expect(
      isSummaryUsable(
        summaryRow({ anchorId: "a2", coveredIds: ["u1", "a1", "u2", "a2"] }),
        path,
      ),
    ).toBe(true);
  });

  it("is unusable when a Delete inside the range removed a covered message", () => {
    const path = fiveTurns().filter((m) => m.id !== "u2");
    expect(
      isSummaryUsable(
        summaryRow({ anchorId: "a2", coveredIds: ["u1", "a1", "u2", "a2"] }),
        path,
      ),
    ).toBe(false);
  });

  it("is unusable when the anchor itself is not on the path", () => {
    const path = fiveTurns().filter((m) => m.id !== "a2");
    expect(
      isSummaryUsable(
        summaryRow({ anchorId: "a2", coveredIds: ["u1", "a1", "u2", "a2"] }),
        path,
      ),
    ).toBe(false);
  });

  it("stays usable when a Delete lands in the kept tail", () => {
    const path = fiveTurns().filter((m) => m.id !== "u4");
    expect(
      isSummaryUsable(
        summaryRow({ anchorId: "a2", coveredIds: ["u1", "a1", "u2", "a2"] }),
        path,
      ),
    ).toBe(true);
  });

  it("stays usable when an automatic reply follows its anchor", () => {
    const path = [
      user("u1"),
      assistant("a1"),
      { ...assistant("a-auto"), metadata: { automatic: true as const } },
      user("u2"),
    ];
    expect(
      isSummaryUsable(
        summaryRow({ anchorId: "a1", coveredIds: ["u1", "a1"] }),
        path,
      ),
    ).toBe(true);
  });

  it("allows a leaf anchor only when told it is an automatic Turn", () => {
    const path = [user("u1"), assistant("a1")];
    const summary = summaryRow({
      anchorId: "a1",
      coveredIds: ["u1", "a1"],
    });
    expect(isSummaryUsable(summary, path)).toBe(false);
    expect(isSummaryUsable(summary, path, true)).toBe(true);
  });
});

describe("applyTranscriptSummary", () => {
  it("applies the deepest usable summary, replacing the covered prefix", () => {
    const path = fiveTurns();
    const deep = summaryRow({
      anchorId: "a4",
      coveredIds: ["u1", "a1", "u2", "a2", "u3", "a3", "u4", "a4"],
    });
    const { messages, summary } = applyTranscriptSummary(path, [deep]);
    expect(summary).toBe(deep);
    expect(messages).toHaveLength(2);
    expect(messages[0].id).toBe("u5");
    expect(messages[0].role).toBe("user");
    const firstPart = messages[0].parts[0];
    expect(firstPart.type).toBe("text");
    if (firstPart.type === "text") {
      expect(firstPart.text).toContain(SUMMARY_PART_LABEL);
      expect(firstPart.text).toContain(deep.text);
    }
    expect(messages[1].id).toBe("a5");
  });

  it("puts a user-role summary ahead of an automatic reply as the first kept message", () => {
    const path = fiveTurns();
    const auto = {
      ...assistant("a-auto"),
      metadata: { automatic: true as const },
    };
    const withAuto = [...path.slice(0, 2), auto, ...path.slice(2)];
    const summary = summaryRow({
      anchorId: "a1",
      coveredIds: ["u1", "a1"],
    });
    const applied = applyTranscriptSummary(withAuto, [summary]);
    expect(applied.summary).toBe(summary);
    const [summaryMessage, automaticReply] = applied.messages;
    expect(summaryMessage.role).toBe("user");
    expect(summaryMessage.id).toBe(`${summary.id}-summary`);
    const firstPart = summaryMessage.parts[0];
    expect(firstPart.type).toBe("text");
    if (firstPart.type === "text") {
      expect(firstPart.text).toContain(SUMMARY_PART_LABEL);
      expect(firstPart.text).toContain(summary.text);
    }
    expect(automaticReply.id).toBe("a-auto");
    expect(automaticReply.parts).toEqual(auto.parts);
  });

  it("skips a summary a Delete inside its range made unusable and falls back to an earlier one", () => {
    const path = fiveTurns().filter((m) => m.id !== "u4");
    const deep = summaryRow({
      anchorId: "a4",
      coveredIds: ["u1", "a1", "u2", "a2", "u3", "a3", "u4", "a4"],
    });
    const shallow = summaryRow({
      anchorId: "a2",
      coveredIds: ["u1", "a1", "u2", "a2"],
    });
    const { messages, summary } = applyTranscriptSummary(path, [deep, shallow]);
    expect(summary).toBe(shallow);
    expect(messages[0].id).toBe("u3");
  });

  it("a Delete of the user that opened the turn after the anchor makes it unusable", () => {
    const path = fiveTurns().filter((m) => m.id !== "u2");
    const summary = summaryRow({
      anchorId: "a1",
      coveredIds: ["u1", "a1"],
    });
    const { messages, summary: found } = applyTranscriptSummary(path, [
      summary,
    ]);
    expect(found).toBeUndefined();
    expect(messages).toBe(path);
  });

  it("at the same anchor the newest row wins", () => {
    const path = fiveTurns();
    const newer = summaryRow({
      id: "newer",
      anchorId: "a2",
      coveredIds: ["u1", "a1", "u2", "a2"],
      createdAt: new Date("2026-01-02T00:00:00Z"),
    });
    const older = summaryRow({
      id: "older",
      anchorId: "a2",
      coveredIds: ["u1", "a1", "u2", "a2"],
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });
    const { summary } = applyTranscriptSummary(path, [newer, older]);
    expect(summary?.id).toBe("newer");
  });

  it("returns the path untouched when no summary is usable", () => {
    const path = fiveTurns();
    const offPath = summaryRow({
      anchorId: "a2",
      coveredIds: ["not-on-the-path"],
    });
    const { messages, summary } = applyTranscriptSummary(path, [offPath]);
    expect(summary).toBeUndefined();
    expect(messages).toBe(path);
  });

  it("replays the latest summarised Skill loads as clearable tool results without two assistant messages in a row", async () => {
    const path = fiveTurns();
    path[1] = assistant("a1", [...skillPair("docs"), ...skillPair("ops")]);
    path[3] = assistant("a2", skillPair("docs"));
    path[7] = assistant("a4", skillPair("ops"));
    const summary = summaryRow({
      anchorId: "a2",
      coveredIds: ["u1", "a1", "u2", "a2"],
    });
    const { messages } = applyTranscriptSummary(path, [summary]);
    expect(messages[0].id).toBe("u3");
    expect(messages[1].id).toBe("a3");
    expect(messages[1].parts.slice(0, 1)).toEqual(skillPair("docs"));
    for (let i = 1; i < messages.length; i += 1) {
      expect(
        messages[i - 1].role === "assistant" &&
          messages[i].role === "assistant",
      ).toBe(false);
    }
    const replay = await convertToModelMessages(messages);
    expect(JSON.stringify(replay)).toContain("body of docs");
    expect(JSON.stringify(replay).match(/body of ops/g)).toHaveLength(1);
    const cleared = clearStaleToolResults(replay, {
      keepRecent: 1,
      batchSize: 1,
    });
    expect(JSON.stringify(cleared)).not.toContain("body of docs");
    expect(JSON.stringify(cleared)).toContain("body of ops");
  });

  it("replays summarised Skill loads in a synthetic assistant message when only a kept user message follows the anchor", async () => {
    const path = [user("u1"), assistant("a1", skillPair("docs")), user("u2")];
    const summary = summaryRow({
      anchorId: "a1",
      coveredIds: ["u1", "a1"],
    });
    const { messages } = applyTranscriptSummary(path, [summary]);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(messages[1].id).toBe("a1-sum-skills");
    expect(messages[1].parts).toEqual(skillPair("docs"));
    const replay = await convertToModelMessages(messages);
    expect(JSON.stringify(replay)).toContain("body of docs");
  });

  it("puts a leaf-anchored summary in a user message and replays skills after it", () => {
    const path = [user("u1"), assistant("a1", skillPair("docs"))];
    const summary = summaryRow({
      anchorId: "a1",
      coveredIds: ["u1", "a1"],
    });
    const applied = applyTranscriptSummary(path, [summary], undefined, {
      allowLeafAnchor: true,
    });
    expect(applied.summary).toBe(summary);
    expect(applied.messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
    ]);
    const summaryPart = applied.messages[0].parts[0];
    expect(summaryPart.type).toBe("text");
    if (summaryPart.type === "text") {
      expect(summaryPart.text).toContain(SUMMARY_PART_LABEL);
      expect(summaryPart.text).toContain(summary.text);
    }
    expect(applied.messages[1].parts[0]).toMatchObject({
      type: "tool-loadSkill",
      input: { name: "docs" },
    });
  });

  it("puts a user-role summary before an automatic reply and prepends its replayed skill", () => {
    const path = [
      user("u1"),
      assistant("a1", skillPair("docs")),
      { ...assistant("a-auto"), metadata: { automatic: true as const } },
      user("u2"),
    ];
    const summary = summaryRow({
      anchorId: "a1",
      coveredIds: ["u1", "a1"],
    });
    const applied = applyTranscriptSummary(path, [summary]);
    expect(applied.messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    expect(applied.messages[0]?.id).toBe(`${summary.id}-summary`);
    expect(applied.messages[0]?.parts[0]).toMatchObject({ type: "text" });
    expect(applied.messages[1]?.id).toBe("a-auto");
    expect(applied.messages[1]?.parts[0]).toMatchObject({
      type: "tool-loadSkill",
      input: { name: "docs" },
    });
  });

  it("leaves a summary unread when nothing follows its anchor — it cannot ride a kept user message", () => {
    const path = fiveTurns();
    const leaf = summaryRow({
      anchorId: "a5",
      coveredIds: path.map((m) => m.id),
    });
    const { messages, summary } = applyTranscriptSummary(path, [leaf]);
    expect(summary).toBeUndefined();
    expect(messages).toBe(path);
  });
});

describe("summaryAnchorIndex", () => {
  it("is the assistant before the kept turns, counting from the leaf", () => {
    const path = fiveTurns();
    expect(summaryAnchorIndex(path, 4)).toBe(1);
    expect(summaryAnchorIndex(path, 1)).toBe(7);
  });

  it("is undefined when the path does not hold a full tail", () => {
    const path = [user("u1"), assistant("a1"), user("u2"), assistant("a2")];
    expect(summaryAnchorIndex(path, 4)).toBeUndefined();
    expect(summaryAnchorIndex(path, 1)).toBe(1);
  });

  it("counts a leaf assistant as ending a turn (the seeded loadSkill leaf)", () => {
    const path = [...fiveTurns(), user("u6"), assistant("a-seed")];
    expect(summaryAnchorIndex(path, 1)).toBe(9);
  });

  it("counts an automatic reply after an assistant as its own turn end", () => {
    const automatic = {
      ...assistant("a-auto"),
      metadata: { automatic: true as const },
    };
    const path = [user("u1"), assistant("a1"), automatic, user("u2")];
    expect(summaryAnchorIndex(path, 1)).toBe(1);
    expect(summaryAnchorIndex(path, 0)).toBe(2);
  });
});

describe("the trigger and the backstop", () => {
  it("only ever fires with a declared window and a reading", () => {
    expect(transcriptSummaryDueAfterTurn(8_001, 10_000)).toBe(true);
    expect(transcriptSummaryDueAfterTurn(7_999, 10_000)).toBe(false);
    expect(transcriptSummaryDueAfterTurn(9_000, undefined)).toBe(false);
    expect(transcriptSummaryDueAfterTurn(undefined, 10_000)).toBe(false);
  });

  it("keeps one turn when the trigger reading was taken with a summary", () => {
    expect(transcriptSummaryKeptTurns(undefined)).toBe(4);
    expect(transcriptSummaryKeptTurns("sum-1")).toBe(1);
  });

  describe("transcriptSummaryBackstopDue", () => {
    const path = fiveTurns();
    const usable = summaryRow({
      anchorId: "a2",
      coveredIds: ["u1", "a1", "u2", "a2"],
    });
    const base = {
      projectedOccupancy: 9_600 as number | undefined,
      contextWindow: 10_000 as number | undefined,
      summaries: [] as AgentSessionSummaryRow[],
      path,
    };

    it("is due past the backstop wall with no usable summary", () => {
      expect(
        transcriptSummaryBackstopDue({
          ...base,
          usableSummary: undefined,
          readingSummaryId: undefined,
        }),
      ).toBe(true);
    });

    it("is not due when a usable summary exists", () => {
      expect(
        transcriptSummaryBackstopDue({
          ...base,
          usableSummary: usable,
          readingSummaryId: undefined,
          summaries: [usable],
        }),
      ).toBe(false);
    });

    it("is due for a stale reading after a Delete, beneath the wall", () => {
      const pathAfterDelete = path.filter((m) => m.id !== "u2");
      expect(
        transcriptSummaryBackstopDue({
          ...base,
          projectedOccupancy: 7_000,
          usableSummary: undefined,
          readingSummaryId: usable.id,
          summaries: [usable],
          path: pathAfterDelete,
        }),
      ).toBe(true);
    });

    describe("after a turn that overflowed", () => {
      const overflowedReply = (summaryId?: string): PlatypusUIMessage => ({
        id: "a6",
        role: "assistant",
        parts: [],
        metadata: {
          contextOverflow: true,
          ...(summaryId ? { summaryId } : {}),
        },
      });

      it("is due with no window and no reading", () => {
        expect(
          transcriptSummaryBackstopDue({
            ...base,
            projectedOccupancy: undefined,
            contextWindow: undefined,
            usableSummary: undefined,
            readingSummaryId: undefined,
            path: [...path, overflowedReply(), user("u7")],
          }),
        ).toBe(true);
      });

      it("is due when the only usable summary is the one that overflowed", () => {
        expect(
          transcriptSummaryBackstopDue({
            ...base,
            projectedOccupancy: undefined,
            usableSummary: usable,
            readingSummaryId: undefined,
            summaries: [usable],
            path: [...path, overflowedReply(usable.id), user("u7")],
          }),
        ).toBe(true);
      });

      it("is not due once a summary newer than the overflowed turn's is usable", () => {
        expect(
          transcriptSummaryBackstopDue({
            ...base,
            projectedOccupancy: undefined,
            usableSummary: usable,
            readingSummaryId: undefined,
            summaries: [usable],
            path: [...path, overflowedReply(), user("u7")],
          }),
        ).toBe(false);
      });

      it("is not due for an overflow further back than the last reply", () => {
        expect(
          transcriptSummaryBackstopDue({
            ...base,
            projectedOccupancy: undefined,
            usableSummary: undefined,
            readingSummaryId: undefined,
            path: [
              ...path,
              overflowedReply(),
              user("u7"),
              assistant("a7"),
              user("u8"),
            ],
          }),
        ).toBe(false);
      });
    });

    it("is never due without a declared window or a reading", () => {
      expect(
        transcriptSummaryBackstopDue({
          ...base,
          contextWindow: undefined,
          usableSummary: undefined,
          readingSummaryId: undefined,
        }),
      ).toBe(false);
      expect(
        transcriptSummaryBackstopDue({
          ...base,
          projectedOccupancy: undefined,
          usableSummary: undefined,
          readingSummaryId: undefined,
        }),
      ).toBe(false);
    });
  });
});

describe("lastOccupancyReading / projectedOccupancyOf", () => {
  it("reads the last assistant reading and its summary id", () => {
    const path = fiveTurns();
    path[7] = {
      ...path[7],
      metadata: {
        contextOccupancy: { inputTokens: 900, outputTokens: 90 },
        summaryId: "sum-old",
      },
    };
    const last = lastOccupancyReading(path);
    expect(last).toMatchObject({
      reading: { inputTokens: 900, outputTokens: 90 },
      summaryId: "sum-old",
    });
    expect(projectedOccupancyOf(path)).toMatchObject({
      projected: 990,
      summaryId: "sum-old",
    });
  });

  it("returns nothing when every reading was erased or never reported", () => {
    const path = fiveTurns();
    path[9] = {
      ...path[9],
      metadata: { contextOccupancy: null },
    };
    expect(lastOccupancyReading(path)).toBeUndefined();
  });
});

const seedSummaryTable = (agent: Record<string, unknown> = {}) =>
  seedDb({
    agent_session_summary: [],
    agent: [
      {
        id: "agent-1",
        workspaceId: "ws-1",
        organizationId: null,
        providerId: "p1",
        modelId: "m1",
        ...agent,
      },
    ],
  });

const SUMMARY_REASONING: ReasoningMap = {
  always: { preserve_thinking: true },
  thinking: {
    on: { enable_thinking: true },
    off: { enable_thinking: false },
  },
  effort: { high: { reasoning_effort: "high" } },
  budget: { field: "thinking_token_budget" },
  default: { thinking: true, effort: "high" },
};

const thinkingProvider = () =>
  makeProviderRow({
    id: "p1",
    name: "local",
    modelIds: [
      { id: "m1", passthroughFileTypes: [], reasoning: SUMMARY_REASONING },
    ],
  });

const expectSummaryCallSettings = (
  call: Record<string, unknown>,
  reasoningThinking: boolean | null,
) => {
  if (reasoningThinking === false) {
    expect(call.providerOptions).toEqual({
      local: { preserve_thinking: true, enable_thinking: false },
    });
  } else {
    expect(call).not.toHaveProperty("providerOptions");
    expect(call).not.toHaveProperty("reasoning");
  }
  expect(call).not.toHaveProperty("temperature");
  expect(call).not.toHaveProperty("topP");
  expect(call).not.toHaveProperty("thinkingBudget");
};

const withReading = (
  path: PlatypusUIMessage[],
  inputTokens: number,
  summaryId?: string,
): PlatypusUIMessage[] => {
  const last = path[path.length - 1];
  path[path.length - 1] = {
    ...last,
    metadata: {
      contextOccupancy: { inputTokens, outputTokens: 100 },
      ...(summaryId ? { summaryId } : {}),
    },
  };
  return path;
};

const overflowing = (
  path: PlatypusUIMessage[],
  summaryId?: string,
): PlatypusUIMessage[] => {
  const last = path[path.length - 1];
  path[path.length - 1] = {
    ...last,
    metadata: {
      contextOverflow: true,
      ...(summaryId ? { summaryId } : {}),
    },
  };
  return path;
};

const stubPassIO = () => {
  resetMockDb();
  mockGenerateText.mockReset();
  mockGenerateText.mockResolvedValue({
    text: "The summary.",
    usage: { inputTokens: 10, outputTokens: 5 },
  });
  mockResolveGenerationPlan.mockReset();
  mockResolveGenerationPlan.mockResolvedValue({
    plan: { model: { id: "chat-model" } },
    provider: makeProviderRow({
      id: "p1",
      modelIds: [{ id: "m1", passthroughFileTypes: [] }],
    }),
    resolvedModelId: "m1",
  });
};

describe("beforeTurn", () => {
  beforeEach(stubPassIO);

  it("applies the deepest usable summary and reports it, without taking", async () => {
    seedSummaryTable();
    const summary = summaryRow({
      anchorId: "a2",
      coveredIds: ["u1", "a1", "u2", "a2"],
    });

    const result = await beforeTurn({
      orgId: "org-1",
      workspaceId: "ws-1",
      passthroughFileTypes: [],
      path: fiveTurns(),
      summaries: [summary],
      model: {} as never,
      modelId: "m1",
    });

    expect(result.messages[0].id).toBe("u3");
    expect(result.summaryId).toBe(summary.id);
    expect(result.backstopEngaged).toBe(false);
    expect(mockGenerateText).not.toHaveBeenCalled();
  });

  it("waits for and applies a fresh summary when the backstop is due", async () => {
    const fake = seedSummaryTable();
    const path = withReading(fiveTurns(), 9_600);

    const result = await beforeTurn({
      orgId: "org-1",
      workspaceId: "ws-1",
      passthroughFileTypes: [],
      agentSessionId: "chat-1",
      path,
      summaries: [],
      contextWindow: 10_000,
      model: {} as never,
      modelId: "m1",
    });

    const row = fake.tables.agent_session_summary[0];
    expect(row).toMatchObject({ anchorId: "a1", agentSessionId: "chat-1" });
    expect(result.summaryId).toBe(row.id);
    expect(result.backstopEngaged).toBe(true);
    expect(result.messages[0].id).toBe("u2");
  });

  it("uses the character backstop when a Context window is undeclared", async () => {
    const fake = seedSummaryTable();
    const path = fiveTurns();
    const start = path[0];
    path[0] = { ...start, parts: [{ type: "text", text: "x".repeat(2_000) }] };

    const result = await beforeTurn({
      orgId: "org-1",
      workspaceId: "ws-1",
      passthroughFileTypes: [],
      agentSessionId: "chat-1",
      path,
      summaries: [],
      textBudgetChars: 256,
      model: {} as never,
      modelId: "m1",
    });

    expect(result.backstopEngaged).toBe(true);
    expect(result.summaryId).toBe(fake.tables.agent_session_summary[0]?.id);
  });

  it("writes the backstop summary with the turn's own model", async () => {
    const fake = seedSummaryTable();
    const path = withReading(fiveTurns(), 9_600);

    const result = await beforeTurn({
      orgId: "org-1",
      workspaceId: "ws-1",
      passthroughFileTypes: [],
      agentSessionId: "chat-1",
      path,
      summaries: [],
      contextWindow: 10_000,
      model: { id: "chat-model" } as never,
      modelId: "m1",
    });

    expect(result.backstopEngaged).toBe(true);
    expect(fake.tables.agent_session_summary[0]).toMatchObject({
      stats: { modelId: "m1" },
    });
    expect(mockGenerateText).toHaveBeenCalledTimes(1);
    expect(mockGenerateText.mock.calls[0][0]).toMatchObject({
      model: { id: "chat-model" },
    });
  });

  it("never builds on a summary that covers a deleted message", async () => {
    seedSummaryTable();
    const intact = summaryRow({
      id: "sum-intact",
      anchorId: "a1",
      coveredIds: ["u1", "a1"],
      text: "Intact summary.",
    });
    const broken = summaryRow({
      id: "sum-broken",
      anchorId: "a3",
      coveredIds: ["u1", "a1", "u2", "deleted", "a2", "u3", "a3"],
      text: "The deleted secret.",
    });

    await beforeTurn({
      orgId: "org-1",
      workspaceId: "ws-1",
      passthroughFileTypes: [],
      agentSessionId: "chat-1",
      path: withReading(fiveTurns(), 1_000, "sum-broken"),
      summaries: [broken, intact],
      contextWindow: 10_000,
      model: {} as never,
      modelId: "m1",
    });

    expect(mockGenerateText).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(mockGenerateText.mock.calls[0][0]);
    expect(sent).not.toContain("The deleted secret.");
    expect(sent).toContain("Intact summary.");
    expect(sent).toContain("reply a2");
  });

  it("proceeds without a summary when the backstop model fails", async () => {
    const fake = seedSummaryTable();
    const path = withReading(fiveTurns(), 9_600);
    mockGenerateText.mockRejectedValueOnce(new Error("model exploded"));

    const result = await beforeTurn({
      orgId: "org-1",
      workspaceId: "ws-1",
      passthroughFileTypes: [],
      agentSessionId: "chat-1",
      path,
      summaries: [],
      contextWindow: 10_000,
      model: { id: "chat-model" } as never,
      modelId: "m1",
    });

    expect(result.backstopEngaged).toBe(false);
    expect(fake.tables.agent_session_summary).toHaveLength(0);
    expect(mockGenerateText).toHaveBeenCalledTimes(1);
  });

  it("holds the pass output cap to the turn model's declared ceiling", async () => {
    seedSummaryTable();

    await beforeTurn({
      orgId: "org-1",
      workspaceId: "ws-1",
      passthroughFileTypes: [],
      agentSessionId: "chat-1",
      path: withReading(fiveTurns(), 9_600),
      summaries: [],
      contextWindow: 10_000,
      model: { id: "chat-model" } as never,
      modelId: "m1",
      outputCeiling: 4_096,
    });

    expect(mockGenerateText).toHaveBeenCalledTimes(1);
    expect(mockGenerateText.mock.calls[0][0]).toMatchObject({
      model: { id: "chat-model" },
      maxOutputTokens: 4_096,
    });
  });

  it("applies only, never takes, without a agentSessionId (a Trigger run)", async () => {
    const fake = seedSummaryTable();
    const path = withReading(fiveTurns(), 9_600);

    const result = await beforeTurn({
      orgId: "org-1",
      workspaceId: "ws-1",
      passthroughFileTypes: [],
      path,
      summaries: [],
      contextWindow: 10_000,
      model: {} as never,
      modelId: "m1",
    });

    expect(result.backstopEngaged).toBe(false);
    expect(result.summaryId).toBeUndefined();
    expect(result.messages.map((message) => message.id)).toEqual(
      fiveTurns().map((message) => message.id),
    );
    expect(mockGenerateText).not.toHaveBeenCalled();
    expect(fake.tables.agent_session_summary).toHaveLength(0);
  });

  it("does not take when a usable summary already covers the wall", async () => {
    seedSummaryTable();
    const summary = summaryRow({
      anchorId: "a2",
      coveredIds: ["u1", "a1", "u2", "a2"],
    });
    const path = withReading(fiveTurns(), 9_600);

    const result = await beforeTurn({
      orgId: "org-1",
      workspaceId: "ws-1",
      passthroughFileTypes: [],
      agentSessionId: "chat-1",
      path,
      summaries: [summary],
      contextWindow: 10_000,
      model: {} as never,
      modelId: "m1",
    });

    expect(result.summaryId).toBe(summary.id);
    expect(result.backstopEngaged).toBe(false);
    expect(mockGenerateText).not.toHaveBeenCalled();
  });
});

describe("afterTurn", () => {
  beforeEach(stubPassIO);

  const direct = {
    orgId: "org-1",
    workspaceId: "ws-1",
    source: { agentId: "agent-1" },
  } as const;

  it("resolves the summariser with the Session's session id", async () => {
    seedSummaryTable();

    afterTurn({
      agentSessionId: "chat-1",
      ...direct,
      path: overflowing(fiveTurns()),
    });

    await vi.waitFor(() =>
      expect(mockResolveGenerationPlan).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ sessionId: "chat-1" }),
        expect.anything(),
      ),
    );
  });

  it("writes the after-turn summary with the Agent's own resolved model", async () => {
    const fake = seedSummaryTable();

    afterTurn({
      agentSessionId: "chat-1",
      ...direct,
      path: withReading(fiveTurns(), 8_100),
      contextWindow: 10_000,
    });

    await vi.waitFor(() =>
      expect(fake.tables.agent_session_summary).toHaveLength(1),
    );
    expect(fake.tables.agent_session_summary[0]).toMatchObject({
      stats: { modelId: "m1" },
    });
    expect(mockGenerateText).toHaveBeenCalledTimes(1);
    expect(mockGenerateText.mock.calls[0][0]).toMatchObject({
      model: { id: "chat-model" },
    });
  });

  it.each([
    ["off", false],
    ["on", true],
    ["unset", null],
  ] as const)(
    "gives an automatic summary only Thinking-off settings when the Agent's Thinking is %s",
    async (_label, reasoningThinking) => {
      const fake = seedSummaryTable({
        reasoningThinking,
        reasoningEffort: "high",
        thinkingBudget: 512,
        temperature: 0.9,
        topP: 0.8,
      });
      mockResolveGenerationPlan.mockResolvedValue({
        plan: { model: { id: "chat-model" } },
        provider: thinkingProvider(),
        resolvedModelId: "m1",
      });

      afterTurn({
        agentSessionId: "chat-1",
        ...direct,
        path: withReading(fiveTurns(), 8_100),
        contextWindow: 10_000,
      });

      await vi.waitFor(() =>
        expect(fake.tables.agent_session_summary).toHaveLength(1),
      );
      expectSummaryCallSettings(
        mockGenerateText.mock.calls[0][0] as Record<string, unknown>,
        reasoningThinking,
      );
    },
  );

  it("does not retry on a non-overflow model error", async () => {
    const fake = seedSummaryTable();
    mockGenerateText.mockRejectedValueOnce(new Error("provider exploded"));

    afterTurn({
      agentSessionId: "chat-1",
      ...direct,
      path: withReading(fiveTurns(), 8_100),
      contextWindow: 10_000,
    });

    await vi.waitFor(() => expect(mockGenerateText).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mockGenerateText).toHaveBeenCalledTimes(1);
    expect(fake.tables.agent_session_summary).toHaveLength(0);
  });

  it("takes exactly one summary when the final occupancy crosses 0.8", async () => {
    const fake = seedSummaryTable();

    afterTurn({
      agentSessionId: "chat-1",
      ...direct,
      path: withReading(fiveTurns(), 8_100),
      contextWindow: 10_000,
    });

    await vi.waitFor(() =>
      expect(fake.tables.agent_session_summary).toHaveLength(1),
    );
    expect(fake.tables.agent_session_summary[0]).toMatchObject({
      agentSessionId: "chat-1",
      anchorId: "a1",
      coveredIds: ["u1", "a1"],
      text: "The summary.",
    });
  });

  it("takes nothing when the occupancy is below the trigger", () => {
    const fake = seedSummaryTable();

    afterTurn({
      agentSessionId: "chat-1",
      ...direct,
      path: withReading(fiveTurns(), 7_000),
      contextWindow: 10_000,
    });

    expect(fake.tables.agent_session_summary).toHaveLength(0);
  });

  it("takes nothing for a model with no declared Context window", () => {
    const fake = seedSummaryTable();

    afterTurn({
      agentSessionId: "chat-1",
      ...direct,
      path: withReading(fiveTurns(), 99_000),
    });

    expect(fake.tables.agent_session_summary).toHaveLength(0);
  });

  it("keeps one turn when the triggering reading was taken with a summary", async () => {
    const fake = seedSummaryTable();

    afterTurn({
      agentSessionId: "chat-1",
      ...direct,
      path: withReading(fiveTurns(), 8_100, "sum-old"),
      contextWindow: 10_000,
    });

    await vi.waitFor(() =>
      expect(fake.tables.agent_session_summary).toHaveLength(1),
    );
    expect(fake.tables.agent_session_summary[0]).toMatchObject({
      anchorId: "a4",
    });
  });

  it("takes a summary after a turn that overflowed, with no window or reading", async () => {
    const fake = seedSummaryTable();

    afterTurn({
      agentSessionId: "chat-1",
      ...direct,
      path: overflowing(fiveTurns()),
    });

    await vi.waitFor(() =>
      expect(fake.tables.agent_session_summary).toHaveLength(1),
    );
    expect(fake.tables.agent_session_summary[0]).toMatchObject({
      anchorId: "a1",
    });
  });

  it("shrinks from the summary the overflowed reply ran with", async () => {
    const fake = seedSummaryTable();

    afterTurn({
      agentSessionId: "chat-1",
      ...direct,
      path: overflowing(fiveTurns(), "sum-old"),
    });

    await vi.waitFor(() =>
      expect(fake.tables.agent_session_summary).toHaveLength(1),
    );
    expect(fake.tables.agent_session_summary[0]).toMatchObject({
      anchorId: "a4",
    });
  });

  it("never throws when the pass fails: it logs and writes nothing", async () => {
    const fake = seedSummaryTable();
    mockResolveGenerationPlan.mockRejectedValueOnce(new Error("agent gone"));

    expect(() =>
      afterTurn({
        agentSessionId: "chat-1",
        ...direct,
        path: withReading(fiveTurns(), 8_100),
        contextWindow: 10_000,
      }),
    ).not.toThrow();

    await vi.waitFor(() =>
      expect(mockResolveGenerationPlan).toHaveBeenCalled(),
    );
    expect(fake.tables.agent_session_summary).toHaveLength(0);
  });

  it("never throws when the model call fails: it logs and writes nothing", async () => {
    const fake = seedSummaryTable();
    mockGenerateText.mockRejectedValueOnce(new Error("provider exploded"));

    expect(() =>
      afterTurn({
        agentSessionId: "chat-1",
        ...direct,
        path: withReading(fiveTurns(), 8_100),
        contextWindow: 10_000,
      }),
    ).not.toThrow();

    await vi.waitFor(() => expect(mockGenerateText).toHaveBeenCalled());
    expect(fake.tables.agent_session_summary).toHaveLength(0);
  });
});

describe("compactTranscript", () => {
  beforeEach(stubPassIO);

  it("writes the /compact summary with the Agent's own resolved model", async () => {
    const fake = seedSummaryTable();

    const row = await compactTranscript({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      source: { agentId: "agent-1" },
      path: fiveTurns(),
      instruction: "Keep the decisions.",
    });

    expect(row?.stats?.modelId).toBe("m1");
    expect(fake.tables.agent_session_summary).toHaveLength(1);
    expect(mockGenerateText).toHaveBeenCalledTimes(1);
    expect(mockGenerateText.mock.calls[0][0]).toMatchObject({
      model: { id: "chat-model" },
    });
  });

  it.each([
    ["off", false],
    ["on", true],
    ["unset", null],
  ] as const)(
    "gives /compact only Thinking-off settings when the Agent's Thinking is %s",
    async (_label, reasoningThinking) => {
      const fake = seedSummaryTable({
        reasoningThinking,
        reasoningEffort: "high",
        thinkingBudget: 512,
        temperature: 0.9,
        topP: 0.8,
      });
      mockResolveGenerationPlan.mockResolvedValue({
        plan: { model: { id: "chat-model" } },
        provider: thinkingProvider(),
        resolvedModelId: "m1",
      });

      const row = await compactTranscript({
        agentSessionId: "chat-compact-thinking",
        orgId: "org-1",
        workspaceId: "ws-1",
        source: { agentId: "agent-1" },
        path: fiveTurns(),
      });

      expect(row).toBeDefined();
      expect(fake.tables.agent_session_summary).toHaveLength(1);
      expectSummaryCallSettings(
        mockGenerateText.mock.calls[0][0] as Record<string, unknown>,
        reasoningThinking,
      );
    },
  );

  it("stops waiting on a hung summary and lets a later manual compaction run", async () => {
    const fake = seedSummaryTable();
    vi.useFakeTimers();
    // why: the provider never responds, so the first pass is abandoned only by the deadline
    mockGenerateText.mockImplementationOnce(() => new Promise(() => {}));

    const hung = compactTranscript({
      agentSessionId: "chat-compact-hang",
      orgId: "org-1",
      workspaceId: "ws-1",
      source: { agentId: "agent-1" },
      path: fiveTurns(),
    });

    await vi.advanceTimersByTimeAsync(TRANSCRIPT_SUMMARY_TIMEOUT_MS);
    await expect(hung).resolves.toBeUndefined();

    vi.useRealTimers();
    const row = await compactTranscript({
      agentSessionId: "chat-compact-hang",
      orgId: "org-1",
      workspaceId: "ws-1",
      source: { agentId: "agent-1" },
      path: fiveTurns(),
    });

    expect(row).toBeDefined();
    expect(fake.tables.agent_session_summary).toHaveLength(1);
  });

  it("keeps steering text marked as the User's when compacting", async () => {
    seedSummaryTable();
    const path = fiveTurns();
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

    const row = await compactTranscript({
      agentSessionId: "chat-1",
      orgId: "org-1",
      workspaceId: "ws-1",
      source: { agentId: "agent-1" },
      path,
      instruction: "Keep the decisions.",
    });

    expect(row?.coveredIds).toEqual(path.map((message) => message.id));
    const sent = (
      mockGenerateText.mock.calls[0]?.[0] as {
        messages: Array<{
          role: string;
          content: string | Array<{ type: string; text?: string }>;
        }>;
      }
    ).messages;
    const steeringIndex = sent.findIndex(
      (message) =>
        message.role === "user" &&
        Array.isArray(message.content) &&
        message.content.some(
          (part) => part.type === "text" && part.text === "steer words",
        ),
    );
    expect(steeringIndex).toBeGreaterThan(0);
    expect(sent[steeringIndex - 1]?.role).toBe("assistant");
    expect(JSON.stringify(sent[steeringIndex - 1])).toContain("before steer");
    expect(sent[steeringIndex + 1]?.role).toBe("assistant");
    expect(JSON.stringify(sent[steeringIndex + 1])).toContain("after steer");
  });
});

describe("registerTranscriptSummary deadline", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("evicts a hung entry at the deadline so a later summary starts fresh", async () => {
    vi.useFakeTimers();
    const agentSessionId = "chat-hung-summary";
    const hungStart = vi.fn(
      () => new Promise<AgentSessionSummaryRow | undefined>(() => {}),
    );
    const first = registerTranscriptSummary(agentSessionId, hungStart);

    await vi.advanceTimersByTimeAsync(TRANSCRIPT_SUMMARY_TIMEOUT_MS);
    await expect(first).resolves.toBeUndefined();

    const secondStart = vi.fn(() => Promise.resolve(undefined));
    await registerTranscriptSummary(agentSessionId, secondStart);
    expect(secondStart).toHaveBeenCalledTimes(1);
  });

  it("aborts the hung call's signal at the deadline", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const first = registerTranscriptSummary(
      "chat-abort-summary",
      (nextSignal) => {
        signal = nextSignal;
        return new Promise<AgentSessionSummaryRow | undefined>(() => {});
      },
    );

    await vi.advanceTimersByTimeAsync(TRANSCRIPT_SUMMARY_TIMEOUT_MS);
    expect(signal?.aborted).toBe(true);
    await expect(first).resolves.toBeUndefined();
  });
});
