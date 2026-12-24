import { describe, it, expect } from "vitest";
import { CHAT_SELECTION_ERROR, turnRequest } from "./chat-turn";

describe("turnRequest", () => {
  it("sends an Agent turn as the Agent and the search toggle alone", () => {
    expect(turnRequest({ selection: { agentId: "a1" }, search: true })).toEqual(
      {
        ok: true,
        body: { agentId: "a1", search: true },
      },
    );
  });

  it("sends no generation settings beyond the Agent and search", () => {
    expect(
      turnRequest({ selection: { agentId: "a1" }, search: false }),
    ).toEqual({ ok: true, body: { agentId: "a1", search: false } });
  });

  it("refuses with no Agent", () => {
    expect(turnRequest({ selection: { agentId: "" }, search: false })).toEqual({
      ok: false,
      reason: CHAT_SELECTION_ERROR,
    });
  });
});
