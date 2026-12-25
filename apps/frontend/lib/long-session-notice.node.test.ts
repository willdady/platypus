import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
  contextTextSize,
  fallbackContextBudgetChars,
  type PlatypusUIMessage,
} from "@platypus/schemas";
import {
  LONG_SESSION_CONTEXT_FRACTION,
  isLongAgentSession,
} from "./long-session-notice";
import type { AgentSessionTranscriptSummary } from "./agent-session-summary";

function user(id: string, text = id): PlatypusUIMessage {
  return { id, role: "user", parts: [{ type: "text", text }] };
}

function assistant(
  id: string,
  options: {
    text?: string;
    inputTokens?: number;
    outputTokens?: number | null;
    summaryId?: string;
  } = {},
): PlatypusUIMessage {
  const metadata: Record<string, unknown> = {};
  if (options.inputTokens !== undefined) {
    metadata.contextOccupancy = {
      inputTokens: options.inputTokens,
      outputTokens: options.outputTokens,
    };
  }
  if (options.summaryId !== undefined) metadata.summaryId = options.summaryId;
  return {
    id,
    role: "assistant",
    parts: [{ type: "text", text: options.text ?? id }],
    ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
  };
}

function summary(
  over: Partial<AgentSessionTranscriptSummary> &
    Pick<AgentSessionTranscriptSummary, "anchorId" | "coveredIds">,
): AgentSessionTranscriptSummary {
  return {
    id: `${over.anchorId}-sum`,
    agentSessionId: "agent-session-1",
    text: "The summary.",
    stats: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...over,
  };
}

function halfMessageBudget(budget = DEFAULT_MAX_EXTRACTED_TEXT_CHARS): number {
  return fallbackContextBudgetChars(budget) * LONG_SESSION_CONTEXT_FRACTION;
}

function messagesWithTextSize(size: number): PlatypusUIMessage[] {
  const base = [user("u1"), assistant("a1", { text: "" })];
  return [
    user("u1"),
    assistant("a1", { text: "x".repeat(size - contextTextSize(base)) }),
  ];
}

describe("isLongAgentSession", () => {
  describe("with a declared Context window", () => {
    it("is long at half the window and not just under it", () => {
      const window = 10_000;
      const atHalf = [
        user("u1"),
        assistant("a1", { inputTokens: 4_900, outputTokens: 100 }),
      ];
      const justUnder = [
        user("u1"),
        assistant("a1", { inputTokens: 4_900, outputTokens: 99 }),
      ];

      expect(
        isLongAgentSession({ messages: atHalf, contextWindow: window }),
      ).toBe(true);
      expect(
        isLongAgentSession({ messages: justUnder, contextWindow: window }),
      ).toBe(false);
    });

    it("falls back to the character budget when no reading exists", () => {
      const messages = [
        user("u1"),
        assistant("a1", {
          text: "x".repeat(halfMessageBudget()),
        }),
      ];

      expect(isLongAgentSession({ messages, contextWindow: 10_000 })).toBe(
        true,
      );
    });

    it("ignores an older reading when the last reply has none", () => {
      const messages = [
        user("u1"),
        assistant("a1", { inputTokens: 9_000, outputTokens: 100 }),
        user("u2"),
        assistant("a2"),
      ];

      expect(isLongAgentSession({ messages, contextWindow: 10_000 })).toBe(
        false,
      );
    });
  });

  describe("with no declared Context window", () => {
    it("compares the character count with half the fallback budget", () => {
      const half = halfMessageBudget();
      const atHalf = messagesWithTextSize(half);
      const justUnder = messagesWithTextSize(half - 1);

      expect(isLongAgentSession({ messages: atHalf })).toBe(true);
      expect(isLongAgentSession({ messages: justUnder })).toBe(false);
    });

    it("uses the model's maxExtractedTextChars for the fallback budget", () => {
      const budget = 1_000;
      const messages = messagesWithTextSize(halfMessageBudget(budget));

      expect(
        isLongAgentSession({
          messages,
          maxExtractedTextChars: budget,
        }),
      ).toBe(true);
      expect(isLongAgentSession({ messages })).toBe(false);
    });

    it("counts only messages after an applied Transcript summary", () => {
      const covered = [
        user("u1", "x".repeat(halfMessageBudget() + 100)),
        assistant("a1", { text: "short" }),
      ];
      const reading = {
        inputTokens: 1,
        outputTokens: 0,
        summaryId: "a1-sum",
      };
      const tail = [
        user("u2", "small"),
        assistant("a2", { text: "small", ...reading }),
      ];
      const applied = summary({
        anchorId: "a1",
        coveredIds: ["u1", "a1"],
      });

      expect(
        isLongAgentSession({
          messages: [...covered, ...tail],
          summaries: [applied],
        }),
      ).toBe(false);

      const tailBase = [
        user("u2", ""),
        assistant("a2", { text: "small", ...reading }),
      ];
      const longTail = [
        user("u2", "y".repeat(halfMessageBudget() - contextTextSize(tailBase))),
        assistant("a2", { text: "small", ...reading }),
      ];
      expect(
        isLongAgentSession({
          messages: [...covered, ...longTail],
          summaries: [applied],
        }),
      ).toBe(true);
    });
  });

  it("is not long when a summary applies and the last reading predates it", () => {
    const messages = [
      user("u1"),
      assistant("a1", { inputTokens: 9_000, outputTokens: 100 }),
      user("u2"),
      assistant("a2", { inputTokens: 9_000, outputTokens: 100 }),
    ];
    const applied = summary({ anchorId: "a1", coveredIds: ["u1", "a1"] });

    expect(
      isLongAgentSession({
        messages,
        summaries: [applied],
        contextWindow: 10_000,
      }),
    ).toBe(false);
  });

  it("uses the fresh reading after a summary when the turn ran through it", () => {
    const messages = [
      user("u1"),
      assistant("a1", { inputTokens: 9_000, outputTokens: 100 }),
      user("u2"),
      assistant("a2", {
        inputTokens: 4_900,
        outputTokens: 100,
        summaryId: "a1-sum",
      }),
    ];
    const applied = summary({ anchorId: "a1", coveredIds: ["u1", "a1"] });

    expect(
      isLongAgentSession({
        messages,
        summaries: [applied],
        contextWindow: 10_000,
      }),
    ).toBe(true);
  });
});
