import { describe, it, expect } from "vitest";
import { TURN_SELECTION_ERROR, turnRequest } from "./turn";

describe("turnRequest", () => {
  it("sends an Agent turn as the Agent alone", () => {
    expect(turnRequest({ selection: { agentId: "a1" } })).toEqual({
      ok: true,
      body: { agentId: "a1" },
    });
  });

  it("refuses with no Agent", () => {
    expect(turnRequest({ selection: { agentId: "" } })).toEqual({
      ok: false,
      reason: TURN_SELECTION_ERROR,
    });
  });
});
