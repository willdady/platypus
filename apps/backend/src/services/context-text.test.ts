import { describe, it, expect } from "vitest";
import {
  capContextText,
  capContextTextResult,
  fenceContextData,
} from "./context-text.ts";

describe("capContextText", () => {
  it("returns values within the budget unchanged", () => {
    expect(capContextText("hello", 5, "test")).toBe("hello");
  });

  it("bounds the entire fenced block and truncation notice to maxChars", () => {
    const budget = 150;
    const input = "x".repeat(400);
    const capped = capContextText(input, budget, "tool result");

    expect(capped.length).toBeLessThanOrEqual(budget);
    expect(capped).toMatch(
      /^`{3,}\nx+\n`{3,}\n\n\[truncated: tool result; kept \d+ of 400 characters\]$/,
    );
  });

  it("keeps total length within a 50,000-character budget even with 25,000 backticks and 25,000 tildes", () => {
    const budget = 50_000;
    const adversarial = `${"`".repeat(25_000)}${"~".repeat(25_000)}TAIL`;
    const capped = capContextText(adversarial, budget, "tool result");

    expect(capped.length).toBeLessThanOrEqual(budget);
    expect(capped).not.toContain("TAIL");
    expect(capped).toContain(`[truncated: tool result; kept `);
  });

  it("does not split surrogate pairs when fitting within maxChars", () => {
    const prefix = "a".repeat(80);
    const input = `${prefix}🦆${"b".repeat(200)}`;
    const sample = fenceContextData(prefix);
    const notice = `\n\n[truncated: sample; kept ${prefix.length} of ${input.length} characters]`;
    const budget = sample.length + notice.length + 1;

    const capped = capContextText(input, budget, "sample");

    expect(capped.length).toBeLessThanOrEqual(budget);
    expect(capped).not.toContain("\uD83E");
    expect(capped).toContain(`kept ${prefix.length} of ${input.length}`);
  });

  it("re-caps an already capped block to a smaller total budget while preserving original length", () => {
    const first = capContextTextResult("a".repeat(500), 200, "event data");
    expect(first.truncated).toBe(true);
    expect(first.originalChars).toBe(500);
    const second = capContextText(first, 120, "event data");

    expect(second.length).toBeLessThanOrEqual(120);
    expect(second).toMatch(/kept \d+ of 500 characters\]$/);
  });

  it("handles zero and tiny budgets without exceeding maxChars", () => {
    expect(capContextText("hello world", 0, "memory")).toBe("");
    const tiny = capContextText("hello world", 5, "memory");
    expect(tiny.length).toBeLessThanOrEqual(5);
  });

  it("forces fencing while staying within maxChars even when raw text fits before fencing", () => {
    const budget = 200;
    const raw = `${"`".repeat(95)}${"~".repeat(95)}`;
    expect(raw.length).toBeLessThanOrEqual(budget);

    const capped = capContextText(raw, budget, "event data", {
      forceFence: true,
    });
    expect(capped.length).toBeLessThanOrEqual(budget);
    expect(capped).toContain("[truncated: event data;");
  });
});
