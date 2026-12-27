import { describe, it, expect } from "vitest";
import { TURN_SELECTION_ERROR, turnRequest } from "./turn";

describe("turnRequest", () => {
  it("sends an Agent turn as the Agent and the search toggle alone", () => {
    expect(turnRequest({ selection: { agentId: "a1" }, search: true })).toEqual(
      {
        ok: true,
        body: { agentId: "a1", search: true },
      },
    );
  });

  it("refuses with no Agent", () => {
    expect(turnRequest({ selection: { agentId: "" }, search: false })).toEqual({
      ok: false,
      reason: TURN_SELECTION_ERROR,
    });
  });
});
