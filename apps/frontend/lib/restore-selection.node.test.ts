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
        storedSelection: null,
        agents: [agent()],
      }),
    ).toEqual({ agentId: "a1" });
  });

  it("keeps an existing Session whose Agent is gone on that Agent, so it reads read-only", () => {
    expect(
      resolveRestoredSelection({
        agentSessionData: { agentId: "gone" },
        storedSelection: null,
        agents: [agent()],
      }),
    ).toEqual({ agentId: "gone" });
  });

  it("leaves an existing Session with no Agent empty, so it reads read-only", () => {
    expect(
      resolveRestoredSelection({
        agentSessionData: {},
        storedSelection: null,
        agents: [agent()],
      }),
    ).toEqual({ agentId: "" });
  });

  it("restores the last-used Agent on a new Session", () => {
    expect(
      resolveRestoredSelection({
        agentSessionData: undefined,
        storedSelection: { type: "agent", id: "a2" },
        agents: [agent(), agent({ id: "a2", name: "Coder" })],
      }),
    ).toEqual({ agentId: "a2" });
  });

  it("falls back to the first available Agent when the last-used one is gone", () => {
    expect(
      resolveRestoredSelection({
        agentSessionData: undefined,
        storedSelection: { type: "agent", id: "gone" },
        agents: [agent(), agent({ id: "a2" })],
      }),
    ).toEqual({ agentId: "a1" });
  });

  it("falls back to the first available Agent from a remembered bare model, without an error", () => {
    expect(
      resolveRestoredSelection({
        agentSessionData: undefined,
        storedSelection: {
          type: "provider",
          providerId: "p1",
          modelId: "gpt-4",
        },
        agents: [agent(), agent({ id: "a2" })],
      }),
    ).toEqual({ agentId: "a1" });
  });

  it("opens a new Session on the first available Agent with nothing remembered", () => {
    expect(
      resolveRestoredSelection({
        agentSessionData: undefined,
        storedSelection: null,
        agents: [agent(), agent({ id: "a2" })],
      }),
    ).toEqual({ agentId: "a1" });
  });

  it("leaves a new Session with no Agents empty", () => {
    expect(
      resolveRestoredSelection({
        agentSessionData: undefined,
        storedSelection: null,
        agents: [],
      }),
    ).toEqual({ agentId: "" });
  });
});
