import { describe, it, expect } from "vitest";
import type { Agent } from "@platypus/schemas";
import { resolveRestoredSelection } from "./restore-selection";
import type { Serialized } from "./api-write";

function agent(over: Partial<Serialized<Agent>> = {}): Serialized<Agent> {
  return {
    id: "a1",
    name: "Writer",
    ...over,
  } as unknown as Serialized<Agent>;
}

describe("resolveRestoredSelection", () => {
  it("restores an existing Session's Agent", () => {
    expect(
      resolveRestoredSelection({
        agentSessionData: { agentId: "a1" },
        agents: [agent()],
      }),
    ).toEqual({ agentId: "a1" });
  });

  it("keeps an existing Session whose Agent is gone on that Agent, so it reads read-only", () => {
    expect(
      resolveRestoredSelection({
        agentSessionData: { agentId: "gone" },
        agents: [agent()],
      }),
    ).toEqual({ agentId: "gone" });
  });

  it("leaves an existing Session with no Agent empty, so it reads read-only", () => {
    expect(
      resolveRestoredSelection({
        agentSessionData: {},
        agents: [agent()],
      }),
    ).toEqual({ agentId: "" });
  });

  it("opens a new Session on the requested Agent", () => {
    expect(
      resolveRestoredSelection({
        agentSessionData: undefined,
        agents: [agent(), agent({ id: "a2", name: "Coder" })],
        initialAgentId: "a2",
      }),
    ).toEqual({ agentId: "a2" });
  });

  it("falls back to the first available Agent when the requested one is gone", () => {
    expect(
      resolveRestoredSelection({
        agentSessionData: undefined,
        agents: [agent(), agent({ id: "a2" })],
        initialAgentId: "gone",
      }),
    ).toEqual({ agentId: "a1" });
  });

  it("leaves a new Session with no Agents empty", () => {
    expect(
      resolveRestoredSelection({
        agentSessionData: undefined,
        agents: [],
      }),
    ).toEqual({ agentId: "" });
  });
});
