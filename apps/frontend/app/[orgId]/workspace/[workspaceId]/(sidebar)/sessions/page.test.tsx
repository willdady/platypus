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
  });

  it("renders the Session with the id it redirects to", () => {
    render(<AgentSessionPage />);

    const { agentSessionId } = agentSessionProps();
    expect(agentSessionId).toBeTruthy();
    expect(state.replace).toHaveBeenCalledWith(
      `/org-1/workspace/ws-1/sessions/${agentSessionId}`,
    );
  });

  it("keeps the id stable across re-renders", () => {
    const { rerender } = render(<AgentSessionPage />);
    const first = agentSessionProps().agentSessionId;

    rerender(<AgentSessionPage />);

    expect(agentSessionProps().agentSessionId).toBe(first);
  });

  it("pre-selects the Agent and carries the query string through", () => {
    state.search = "agentId=agent-1";

    render(<AgentSessionPage />);

    const { agentSessionId, agentId } = agentSessionProps();
    expect(agentId).toBe("agent-1");
    expect(state.replace).toHaveBeenCalledWith(
      `/org-1/workspace/ws-1/sessions/${agentSessionId}?agentId=agent-1`,
    );
  });

  it("caches the new Session's row as absent", () => {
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
