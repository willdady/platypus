import { describe, expect, it } from "vitest";
import {
  pieceText,
  splitStoredMessage,
} from "./agent-session-message-pieces.ts";

describe("splitStoredMessage steering pieces", () => {
  it("leaves a sandbox upload note out of the User's words", () => {
    const pieces = splitStoredMessage({
      role: "assistant",
      parts: [
        { type: "text", text: "before" },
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
        },
        { type: "text", text: "after" },
      ],
    });

    expect(pieces.map((piece) => piece.speaker)).toEqual([
      "assistant",
      "user",
      "assistant",
    ]);
    expect(pieces.map((piece) => pieceText(piece.parts))).toEqual([
      "before",
      "look at the upload",
      "after",
    ]);
  });
});
