import { describe, expect, it } from "vitest";
import { USER_FACT_TEXT_MAX_LENGTH } from "@platypus/schemas";
import { parseMemoryReply } from "./memory-reply.ts";

const known = new Set(["fact-1", "fact-2"]);

const withFacts = (recap: string, facts: string) =>
  `<recap>\n${recap}\n</recap>\n<facts>\n${facts}\n</facts>`;

describe("parseMemoryReply", () => {
  it("reads the recap and the fact changes", () => {
    expect(
      parseMemoryReply(
        withFacts(
          "A recap",
          JSON.stringify([
            { op: "add", text: "Likes tea" },
            { op: "update", id: "fact-1", text: "Lives in Paris" },
            { op: "remove", id: "fact-2" },
          ]),
        ),
        known,
      ),
    ).toEqual({
      recap: "A recap",
      factChanges: [
        { op: "add", text: "Likes tea" },
        { op: "update", id: "fact-1", text: "Lives in Paris" },
        { op: "remove", id: "fact-2" },
      ],
      droppedFactChanges: 0,
    });
  });

  it.each([
    ["missing", "A recap"],
    ["empty", "<recap>\n   \n</recap>"],
    ["unclosed", "<recap>\nA recap"],
  ])("treats a %s recap section as a failed reply", (_case, text) => {
    expect(parseMemoryReply(text, known)).toEqual({
      recap: null,
      factChanges: [],
      droppedFactChanges: 0,
    });
  });

  it.each([
    ["missing", "<recap>\nA recap\n</recap>"],
    ["invalid JSON", withFacts("A recap", "[not json")],
    ["not a list", withFacts("A recap", JSON.stringify({ op: "add" }))],
  ])("keeps the recap and changes no facts when facts is %s", (_case, text) => {
    expect(parseMemoryReply(text, known)).toEqual({
      recap: "A recap",
      factChanges: [],
      droppedFactChanges: 0,
    });
  });

  it("drops each invalid entry on its own without shortening text", () => {
    const tooLong = "x".repeat(USER_FACT_TEXT_MAX_LENGTH + 1);
    const parsed = parseMemoryReply(
      withFacts(
        "A recap",
        JSON.stringify([
          null,
          "not an object",
          { op: "replace", text: "Unknown op" },
          { op: "add", text: "   " },
          { op: "add", text: tooLong },
          { op: "update", id: "unknown", text: "Unknown id" },
          { op: "update", id: "fact-1", text: "" },
          { op: "remove", id: "unknown" },
          { op: "remove" },
          { op: "add", text: "Valid add" },
          { op: "update", id: "fact-1", text: "Valid update" },
          { op: "remove", id: "fact-2" },
        ]),
      ),
      known,
    );

    expect(parsed.recap).toBe("A recap");
    expect(parsed.factChanges).toEqual([
      { op: "add", text: "Valid add" },
      { op: "update", id: "fact-1", text: "Valid update" },
      { op: "remove", id: "fact-2" },
    ]);
    expect(parsed.droppedFactChanges).toBe(9);
  });
});
