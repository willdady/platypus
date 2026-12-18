import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { Agent, Chat, Provider } from "@platypus/schemas";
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

function provider(
  over: Partial<Serialized<Provider>> = {},
): Serialized<Provider> {
  return {
    id: "p1",
    name: "Test",
    modelIds: [
      { id: "gpt-4", passthroughFileTypes: [] },
      { id: "gpt-5", passthroughFileTypes: [] },
    ],
    ...over,
  } as unknown as Serialized<Provider>;
}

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
  chatData: undefined,
  providers: [provider()],
  agents: [agent()],
  isChatLoading: false,
  workspaceId: WORKSPACE_ID,
  chatId: "c1",
};

beforeEach(() => {
  localStorage.clear();
});

describe("useModelSelection — nothing paints before the ladder resolves", () => {
  it("resolves the stored Agent on the very first render", () => {
    store({ type: "agent", id: "a1" });
    const { renders, painted } = renderTracked(base);

    expect(renders[0].isResolved).toBe(true);
    expect(painted()[0]).toEqual({
      agentId: "a1",
      modelId: "",
      providerId: "",
    });
  });

  it("reports unresolved rather than an empty selection while the chat row is in flight", () => {
    store({ type: "agent", id: "a1" });
    const { renders, painted, rerender } = renderTracked({
      ...base,
      isChatLoading: true,
    });

    expect(renders[0].isResolved).toBe(false);
    expect(renders[0].selection).toEqual({
      agentId: "",
      modelId: "",
      providerId: "",
    });
    expect(painted()).toEqual([]);

    rerender({ ...base, isChatLoading: false });
    expect(painted()[0]).toEqual({
      agentId: "a1",
      modelId: "",
      providerId: "",
    });
  });

  it("stays unresolved while the Agent list is in flight for a chat row naming an Agent", () => {
    store({ type: "agent", id: "a1" });
    const chatData = {
      agentId: "a2",
      providerId: "p1",
      modelId: "gpt-4",
    } as Serialized<Chat>;
    const { painted, rerender } = renderTracked({
      ...base,
      chatData,
      agents: undefined,
    });

    expect(painted()).toEqual([]);

    rerender({ ...base, chatData, agents: [agent({ id: "a2" })] });
    expect(painted()[0]).toEqual({
      agentId: "a2",
      modelId: "",
      providerId: "",
    });
  });

  it("paints the chat row's selection, never the stored one, for an existing chat", () => {
    store({ type: "agent", id: "a1" });
    const { painted } = renderTracked({
      ...base,
      chatData: { providerId: "p1", modelId: "gpt-5" } as Serialized<Chat>,
    });

    expect(painted()[0]).toEqual({
      agentId: "",
      modelId: "gpt-5",
      providerId: "p1",
    });
    expect(painted().every((s) => s.agentId === "")).toBe(true);
  });

  it("lands on the first provider's first model on the first render with empty storage", () => {
    const { renders, painted } = renderTracked(base);

    expect(renders[0].isResolved).toBe(true);
    expect(painted()[0]).toEqual({
      agentId: "",
      modelId: "gpt-4",
      providerId: "p1",
    });
  });

  it("stays unresolved when there is no provider to fall back to", () => {
    const { renders } = renderTracked({ ...base, providers: [] });
    expect(renders[0].isResolved).toBe(false);
  });
});

describe("useModelSelection — initialAgentId (?agentId=)", () => {
  it("wins over the stored selection on a new chat, from the first render", () => {
    store({ type: "agent", id: "a1" });
    const { renders, painted } = renderTracked({
      ...base,
      agents: [agent(), agent({ id: "a2", name: "Agent Two" })],
      initialAgentId: "a2",
    });

    expect(renders[0].isResolved).toBe(true);
    expect(painted()[0]).toEqual({
      agentId: "a2",
      modelId: "",
      providerId: "",
    });
    expect(painted().every((s) => s.agentId === "a2")).toBe(true);
  });

  it("loses to an existing chat row's own Agent", () => {
    const { painted } = renderTracked({
      ...base,
      chatData: { agentId: "a1" } as Serialized<Chat>,
      initialAgentId: "a2",
      agents: [agent(), agent({ id: "a2" })],
    });

    expect(painted()[0]).toEqual({
      agentId: "a1",
      modelId: "",
      providerId: "",
    });
  });
});

describe("useModelSelection — user choice", () => {
  it("a chosen Agent replaces the restored provider/model and persists", () => {
    const { result } = renderTracked(base);

    act(() => result.current.handleModelChange(encodeAgentSelection("a1")));

    expect(result.current.selection).toEqual({
      agentId: "a1",
      modelId: "",
      providerId: "",
    });
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)!) as {
      value: StoredSelection;
    };
    expect(stored.value).toEqual({
      type: "agent",
      id: "a1",
    });
  });

  it("drops the user's pick when the Chat changes and uses the new Chat's own Agent", () => {
    const { result, rerender } = renderTracked({
      ...base,
      chatData: { providerId: "p1", modelId: "gpt-5" } as Serialized<Chat>,
      chatId: "c1",
    });

    act(() => result.current.handleModelChange(encodeAgentSelection("a1")));
    expect(result.current.selection.agentId).toBe("a1");

    rerender({
      ...base,
      agents: [agent(), agent({ id: "a2", name: "Agent Two" })],
      chatData: { agentId: "a2" } as Serialized<Chat>,
      chatId: "c2",
    });

    expect(result.current.selection).toEqual({
      agentId: "a2",
      modelId: "",
      providerId: "",
    });
  });

  it("does not carry a pick into another new Chat in the same session", () => {
    const { result, rerender } = renderTracked(base);

    act(() =>
      result.current.handleModelChange(encodeProviderSelection("p1", "gpt-5")),
    );
    expect(result.current.selection.modelId).toBe("gpt-5");

    rerender({ ...base, chatId: "c2" });

    expect(result.current.selection).toEqual({
      agentId: "",
      modelId: "gpt-4",
      providerId: "p1",
    });
  });

  it("keeps the user's choice when the chat row later names something else", () => {
    const { result, rerender } = renderTracked(base);

    act(() => result.current.handleModelChange(encodeAgentSelection("a1")));
    rerender({
      ...base,
      chatData: { providerId: "p1", modelId: "gpt-5" } as Serialized<Chat>,
    });

    expect(result.current.selection.agentId).toBe("a1");
  });
});

describe("useModelSelection — workspace and stale references", () => {
  it("hands a `?agentId=` naming a deleted Agent back to the ladder", () => {
    const { renders, painted } = renderTracked({
      ...base,
      initialAgentId: "gone",
    });

    expect(renders[0].isResolved).toBe(true);
    expect(painted()[0]).toEqual({
      agentId: "",
      modelId: "gpt-4",
      providerId: "p1",
    });
  });

  it("re-reads storage per workspace rather than carrying a selection across", () => {
    store({ type: "agent", id: "a1" });
    const { result, rerender } = renderTracked(base);
    expect(result.current.selection.agentId).toBe("a1");

    rerender({ ...base, workspaceId: "w2" });

    expect(result.current.selection).toEqual({
      agentId: "",
      modelId: "gpt-4",
      providerId: "p1",
    });
  });

  it("says why it substituted when the chat's Provider is gone", () => {
    const { result } = renderTracked({
      ...base,
      chatData: { providerId: "gone", modelId: "gpt-4" } as Serialized<Chat>,
    });

    expect(result.current.selection).toEqual({
      agentId: "",
      modelId: "gpt-4",
      providerId: "p1",
    });
    expect(result.current.substitution).toEqual({
      missing: "provider",
      source: "chat",
    });
  });

  it("drops the substitution once the user picks for themselves", () => {
    store({ type: "agent", id: "gone" });
    const { result } = renderTracked(base);
    expect(result.current.substitution).toEqual({
      missing: "agent",
      source: "lastUsed",
    });

    act(() => result.current.handleModelChange(encodeAgentSelection("a1")));

    expect(result.current.substitution).toBeUndefined();
  });
});

describe("useModelSelection — only a pick is remembered", () => {
  const storedAgent = () => ({ value: { type: "agent", id: "a1" } });

  it("leaves a stored Agent untouched when a Provider-backed Chat is opened", () => {
    store({ type: "agent", id: "a1" });
    renderTracked({
      ...base,
      chatData: { providerId: "p1", modelId: "gpt-5" } as Serialized<Chat>,
    });

    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toMatchObject(
      storedAgent(),
    );
  });

  it("leaves the stored selection untouched when a new Chat falls back to the first Provider", () => {
    store({ type: "agent", id: "gone" });
    const { result } = renderTracked(base);
    expect(result.current.selection.providerId).toBe("p1");

    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toMatchObject({
      value: { type: "agent", id: "gone" },
    });
  });

  it("leaves the stored selection untouched when a new Chat opens from `?agentId=`", () => {
    store({ type: "agent", id: "a1" });
    const { result } = renderTracked({
      ...base,
      agents: [agent(), agent({ id: "a2" })],
      initialAgentId: "a2",
    });
    expect(result.current.selection.agentId).toBe("a2");

    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toMatchObject(
      storedAgent(),
    );
  });

  it("opens the next new Chat on a Provider's model picked in this one", () => {
    store({ type: "agent", id: "a1" });
    const { result, unmount } = renderTracked(base);

    act(() =>
      result.current.handleModelChange(encodeProviderSelection("p1", "gpt-5")),
    );
    unmount();

    const next = renderTracked(base);
    expect(next.result.current.selection).toEqual({
      agentId: "",
      modelId: "gpt-5",
      providerId: "p1",
    });
  });

  it("restores a selection stored with an expiry that has passed", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        value: { type: "agent", id: "a1" },
        expiresAt: Date.now() - 1,
      }),
    );

    const { result } = renderTracked(base);

    expect(result.current.selection.agentId).toBe("a1");
  });

  it("restores a pick however long ago it was made", () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") });
    try {
      const { result, unmount } = renderTracked(base);
      act(() => result.current.handleModelChange(encodeAgentSelection("a1")));
      unmount();

      vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));

      expect(renderTracked(base).result.current.selection.agentId).toBe("a1");
    } finally {
      vi.useRealTimers();
    }
  });
});
