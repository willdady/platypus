import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { Agent, AgentSession } from "@platypus/schemas";
import {
  useModelSelection,
  type ModelSelection,
  type UseModelSelectionInput,
} from "./use-model-selection";
import {
  encodeAgentSelection,
  encodeProviderSelection,
} from "@/lib/selection-reference";
import type { Serialized } from "@/lib/api-write";
import type { StoredSelection } from "@/lib/restore-selection";

const WORKSPACE_ID = "w1";
const STORAGE_KEY = `platypus:workspace:${WORKSPACE_ID}:lastSelection`;

function agent(over: Partial<Serialized<Agent>> = {}): Serialized<Agent> {
  return {
    id: "a1",
    name: "Agent One",
    providerId: "p1",
    modelId: "gpt-4",
    ...over,
  } as unknown as Serialized<Agent>;
}

function store(value: unknown) {
  return localStorage.setItem(STORAGE_KEY, JSON.stringify({ value }));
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
  workspaceId: WORKSPACE_ID,
};

beforeEach(() => {
  localStorage.clear();
});

describe("useModelSelection — restoring before painting", () => {
  it("resolves the stored Agent on the very first render", () => {
    store({ type: "agent", id: "a2" });
    const { renders, painted } = renderTracked(base);

    expect(renders[0].isResolved).toBe(true);
    expect(painted()[0]).toEqual({ agentId: "a2" });
  });

  it("reports unresolved rather than an empty selection while the Session row is in flight", () => {
    store({ type: "agent", id: "a2" });
    const { renders, painted, rerender } = renderTracked({
      ...base,
      isAgentSessionLoading: true,
    });

    expect(renders[0].isResolved).toBe(false);
    expect(renders[0].selection).toEqual({ agentId: "" });
    expect(painted()).toEqual([]);

    rerender({ ...base, isAgentSessionLoading: false });
    expect(painted()[0]).toEqual({ agentId: "a2" });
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

  it("paints the Session row's Agent, never the stored one, for an existing Session", () => {
    store({ type: "agent", id: "a1" });
    const { painted } = renderTracked({
      ...base,
      agentSessionData: { agentId: "a2" } as Serialized<AgentSession>,
    });

    expect(painted()[0]).toEqual({ agentId: "a2" });
  });

  it("opens a new Session on the last-used Agent, or the first available one", () => {
    store({ type: "agent", id: "a2" });
    expect(renderTracked(base).painted()[0]).toEqual({ agentId: "a2" });

    localStorage.clear();
    expect(renderTracked(base).painted()[0]).toEqual({ agentId: "a1" });
  });

  it("falls back to the first available Agent from a remembered bare model, without an error", () => {
    store({ type: "provider", providerId: "p1", modelId: "gpt-4" });
    const { painted } = renderTracked(base);

    expect(painted()[0]).toEqual({ agentId: "a1" });
  });

  it("leaves a new Session with no Agents empty", () => {
    const { painted } = renderTracked({ ...base, agents: [] });

    expect(painted()[0]).toEqual({ agentId: "" });
  });
});

describe("useModelSelection — initialAgentId (?agentId=)", () => {
  it("wins over the stored selection on a new Session, from the first render", () => {
    store({ type: "agent", id: "a1" });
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

describe("useModelSelection — user choice", () => {
  it("a chosen Agent replaces the restored one and persists", () => {
    const { result } = renderTracked(base);

    act(() => result.current.handleModelChange(encodeAgentSelection("a2")));

    expect(result.current.selection).toEqual({ agentId: "a2" });
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)!) as {
      value: StoredSelection;
    };
    expect(stored.value).toEqual({ type: "agent", id: "a2" });
  });

  it("ignores a bare Provider/model reference", () => {
    const { result } = renderTracked(base);

    act(() =>
      result.current.handleModelChange(encodeProviderSelection("p1", "gpt-5")),
    );

    expect(result.current.selection).toEqual({ agentId: "a1" });
  });

  it("keeps the user's choice even if a Session row later appears", () => {
    const { result, rerender } = renderTracked(base);

    act(() => result.current.handleModelChange(encodeAgentSelection("a2")));
    rerender({
      ...base,
      agentSessionData: { agentId: "a1" } as Serialized<AgentSession>,
    });

    expect(result.current.selection).toEqual({ agentId: "a2" });
  });

  it("leaves the stored selection untouched when a new Session opens from ?agentId=", () => {
    store({ type: "agent", id: "a1" });
    const { result } = renderTracked({
      ...base,
      initialAgentId: "a2",
    });
    expect(result.current.selection.agentId).toBe("a2");

    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toMatchObject({
      value: { type: "agent", id: "a1" },
    });
  });

  it("opens the next new Session on the Agent picked in this one", () => {
    const { result, unmount } = renderTracked(base);

    act(() => result.current.handleModelChange(encodeAgentSelection("a2")));
    unmount();

    expect(renderTracked(base).result.current.selection).toEqual({
      agentId: "a2",
    });
  });

  it("restores a pick however long ago it was made", () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") });
    try {
      const { result, unmount } = renderTracked(base);
      act(() => result.current.handleModelChange(encodeAgentSelection("a2")));
      unmount();

      vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));

      expect(renderTracked(base).result.current.selection.agentId).toBe("a2");
    } finally {
      vi.useRealTimers();
    }
  });
});
