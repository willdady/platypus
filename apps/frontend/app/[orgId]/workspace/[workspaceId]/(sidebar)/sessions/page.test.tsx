import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { SWRConfig, type Cache } from "swr";

const state = {
  replace: vi.fn(),
  search: "",
  user: { id: "u1" } as { id: string } | null,
};

vi.mock("next/navigation", () => ({
  useParams: () => ({ orgId: "org-1", workspaceId: "ws-1" }),
  useRouter: () => ({ replace: state.replace }),
  useSearchParams: () => new URLSearchParams(state.search),
}));

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "http://test",
  useAuth: () => ({ user: state.user }),
}));

vi.mock("@/components/agent-session-view", () => ({
  AgentSessionView: (props: {
    agentSessionId: string;
    initialAgentId?: string;
  }) => (
    <div
      data-testid="agent-session"
      data-agent-session-id={props.agentSessionId}
      data-agent-id={props.initialAgentId ?? ""}
    />
  ),
}));

import AgentSessionPage from "./page";

function agentSessionProps() {
  const el = screen.getByTestId("agent-session");
  return {
    agentSessionId: el.getAttribute("data-agent-session-id")!,
    agentId: el.getAttribute("data-agent-id"),
  };
}

describe("AgentSessionPage", () => {
  beforeEach(() => {
    state.replace.mockClear();
    state.search = "";
    state.user = { id: "u1" };
    localStorage.clear();
  });

  it("goes to the Workspace home when there is no agentId", () => {
    render(<AgentSessionPage />);

    expect(state.replace).toHaveBeenCalledWith("/org-1/workspace/ws-1");
    expect(screen.queryByTestId("agent-session")).not.toBeInTheDocument();
  });

  it("opens an empty Session for the requested Agent and carries it through", () => {
    state.search = "agentId=agent-1";

    render(<AgentSessionPage />);

    const { agentSessionId, agentId } = agentSessionProps();
    expect(agentId).toBe("agent-1");
    expect(state.replace).toHaveBeenCalledWith(
      `/org-1/workspace/ws-1/sessions/${agentSessionId}?agentId=agent-1`,
    );
  });

  it("ignores a remembered Agent", () => {
    localStorage.setItem(
      "platypus:workspace:ws-1:lastSelection",
      JSON.stringify({ value: { type: "agent", id: "agent-2" } }),
    );
    state.search = "agentId=agent-1";

    render(<AgentSessionPage />);

    expect(agentSessionProps().agentId).toBe("agent-1");
  });

  it("keeps the id stable across re-renders", () => {
    state.search = "agentId=agent-1";
    const { rerender } = render(<AgentSessionPage />);
    const first = agentSessionProps().agentSessionId;

    rerender(<AgentSessionPage />);

    expect(agentSessionProps().agentSessionId).toBe(first);
  });

  it("caches the new Session's row as absent", () => {
    state.search = "agentId=agent-1";
    const cache: Cache = new Map();

    render(
      <SWRConfig value={{ provider: () => cache }}>
        <AgentSessionPage />
      </SWRConfig>,
    );

    const key = `http://test/organizations/org-1/workspaces/ws-1/sessions/${agentSessionProps().agentSessionId}`;
    expect(cache.get(key)?.data).toBeNull();
  });

  it("caches the row as absent before the session resolves", () => {
    state.search = "agentId=agent-1";
    state.user = null;
    const cache: Cache = new Map();

    render(
      <SWRConfig value={{ provider: () => cache }}>
        <AgentSessionPage />
      </SWRConfig>,
    );

    const key = `http://test/organizations/org-1/workspaces/ws-1/sessions/${agentSessionProps().agentSessionId}`;
    expect(cache.get(key)?.data).toBeNull();
  });
});
