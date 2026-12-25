import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import type { Agent, AgentSession } from "@platypus/schemas";
import {
  useModelSelection,
  type ModelSelection,
  type UseModelSelectionInput,
} from "./use-model-selection";
import type { Serialized } from "@/lib/api-write";

function agent(over: Partial<Serialized<Agent>> = {}): Serialized<Agent> {
  return {
    id: "a1",
    name: "Agent One",
    providerId: "p1",
    modelId: "gpt-4",
    ...over,
  } as unknown as Serialized<Agent>;
}

function renderTracked(initialProps: UseModelSelectionInput) {
  const renders: { selection: ModelSelection; isResolved: boolean }[] = [];
  const view = renderHook(
    (props: UseModelSelectionInput) => {
      const result = useModelSelection(props);
      renders.push({
        selection: result.selection,
        isResolved: result.isResolved,
      });
      return result;
    },
    { initialProps },
  );
  const painted = () =>
    renders.filter((r) => r.isResolved).map((r) => r.selection);
  return { ...view, renders, painted };
}

const base: UseModelSelectionInput = {
  agentSessionData: undefined,
  agents: [agent(), agent({ id: "a2", name: "Agent Two" })],
  isAgentSessionLoading: false,
};

describe("useModelSelection — resolving before painting", () => {
  it("reports unresolved rather than an empty selection while the Session row is in flight", () => {
    const { renders, painted, rerender } = renderTracked({
      ...base,
      isAgentSessionLoading: true,
    });

    expect(renders[0].isResolved).toBe(false);
    expect(renders[0].selection).toEqual({ agentId: "" });
    expect(painted()).toEqual([]);

    rerender({ ...base, isAgentSessionLoading: false });
    expect(painted()[0]).toEqual({ agentId: "a1" });
  });

  it("stays unresolved while the Agent list is in flight for a Session row naming an Agent", () => {
    const agentSessionData = { agentId: "a2" } as Serialized<AgentSession>;
    const { painted, rerender } = renderTracked({
      ...base,
      agentSessionData,
      agents: undefined,
    });

    expect(painted()).toEqual([]);

    rerender({ ...base, agentSessionData, agents: [agent({ id: "a2" })] });
    expect(painted()[0]).toEqual({ agentId: "a2" });
  });

  it("paints the Session row's Agent for an existing Session", () => {
    const { painted } = renderTracked({
      ...base,
      agentSessionData: { agentId: "a2" } as Serialized<AgentSession>,
    });

    expect(painted()[0]).toEqual({ agentId: "a2" });
  });

  it("opens a new Session on the first available Agent when none is named", () => {
    expect(renderTracked(base).painted()[0]).toEqual({ agentId: "a1" });
  });

  it("leaves a new Session with no Agents empty", () => {
    const { painted } = renderTracked({ ...base, agents: [] });

    expect(painted()[0]).toEqual({ agentId: "" });
  });
});

describe("useModelSelection — initialAgentId (?agentId=)", () => {
  it("wins on a new Session, from the first render", () => {
    const { renders, painted } = renderTracked({
      ...base,
      initialAgentId: "a2",
    });

    expect(renders[0].isResolved).toBe(true);
    expect(painted()[0]).toEqual({ agentId: "a2" });
  });

  it("loses to an existing Session row's own Agent", () => {
    const { painted } = renderTracked({
      ...base,
      agentSessionData: { agentId: "a1" } as Serialized<AgentSession>,
      initialAgentId: "a2",
    });

    expect(painted()[0]).toEqual({ agentId: "a1" });
  });

  it("falls back when ?agentId= names a deleted Agent", () => {
    const { painted } = renderTracked({
      ...base,
      initialAgentId: "gone",
    });

    expect(painted()[0]).toEqual({ agentId: "a1" });
  });
});
