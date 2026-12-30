import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const { reads, requested, replace, authState } = vi.hoisted(() => ({
  reads: new Map<
    string,
    {
      data?: unknown;
      error?: unknown;
      isLoading?: boolean;
      mutate: ReturnType<typeof vi.fn>;
    }
  >(),
  requested: [] as string[],
  replace: vi.fn(),
  authState: { ownsWorkspace: true },
}));

vi.mock("@/hooks/use-scoped-swr", async () => {
  const { useEffect } = await import("react");
  return {
    useScopedSWR: (
      entity: string,
      _scope: unknown,
      config?: { onSuccess?: (data: unknown, key: string) => void },
    ) => {
      requested.push(entity);
      const read = reads.get(entity);
      const data = read?.data;
      const error = read?.error;
      const onSuccess = config?.onSuccess;
      useEffect(() => {
        if (data !== undefined && !error) onSuccess?.(data, entity);
      }, [entity, data, error, onSuccess]);
      return {
        data,
        error,
        isLoading: read?.isLoading ?? false,
        mutate: read?.mutate ?? vi.fn(),
      };
    },
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => new URLSearchParams(window.location.search),
  useParams: () => ({ orgId: "org1", workspaceId: "ws1" }),
}));

vi.mock("@/components/auth-provider", () => ({
  useAuth: () => ({ ownsWorkspace: authState.ownsWorkspace }),
}));

import { AgentSessionsEntry } from "./agent-sessions-entry";

const AGENT_KEY = "agents/a1";
const SESSIONS_KEY = "sessions?agentId=a1&kind=interactive&limit=1";
const ANY_KIND_KEY = "sessions?agentId=a1&limit=1";

function setRead(
  key: string,
  read: { data?: unknown; error?: unknown; isLoading?: boolean },
) {
  reads.set(key, { ...read, mutate: vi.fn() });
}

function seedAgent(agent: unknown = { id: "a1", name: "Agent One" }) {
  setRead(AGENT_KEY, { data: agent });
}

function renderEntry() {
  return render(
    <AgentSessionsEntry orgId="org1" workspaceId="ws1" agentId="a1" />,
  );
}

beforeEach(() => {
  reads.clear();
  requested.length = 0;
  replace.mockReset();
  authState.ownsWorkspace = true;
  window.history.replaceState(null, "", "/");
});

describe("AgentSessionsEntry", () => {
  it("offers a retry, not 'not found', when the archived Agents fail to load", async () => {
    seedAgent(null);
    setRead("agents?archived=true", { error: new Error("503") });
    renderEntry();

    expect(screen.queryByText(/not found/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(reads.get("agents?archived=true")?.mutate).toHaveBeenCalled();
  });

  it("asks for the latest interactive Session and replaces itself with that Session", async () => {
    seedAgent();
    setRead(SESSIONS_KEY, {
      data: { results: [{ id: "c1" }], totalCount: 1 },
    });
    renderEntry();

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/org1/workspace/ws1/sessions/c1"),
    );
  });

  it("opens an empty Session for the Agent when it has none and the viewer is the Owner", async () => {
    seedAgent();
    setRead(SESSIONS_KEY, { data: { results: [], totalCount: 0 } });
    renderEntry();

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/org1/workspace/ws1/sessions?agentId=a1",
      ),
    );
  });

  it("asks only for interactive Sessions, so an Agent with only A2A Sessions opens an empty one", async () => {
    seedAgent();
    setRead(SESSIONS_KEY, { data: { results: [], totalCount: 0 } });
    renderEntry();

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/org1/workspace/ws1/sessions?agentId=a1",
      ),
    );
    expect(requested).toContain(SESSIONS_KEY);
    expect(requested.some((entity) => entity.includes("kind=a2a"))).toBe(false);
  });

  it("keeps an open Sessions tray open through the redirect", async () => {
    window.history.replaceState(null, "", "/?sessions=a1");
    seedAgent();
    setRead(SESSIONS_KEY, { data: { results: [{ id: "c1" }], totalCount: 1 } });
    renderEntry();

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/org1/workspace/ws1/sessions/c1?sessions=a1",
      ),
    );
  });

  it.each([true, false])(
    "opens an archived Agent's latest Session of any kind (Owner: %s)",
    async (ownsWorkspace) => {
      authState.ownsWorkspace = ownsWorkspace;
      setRead(AGENT_KEY, { data: null });
      setRead("agents?archived=true", {
        data: { results: [{ id: "a1", name: "Old", reason: "detached" }] },
      });
      setRead(ANY_KIND_KEY, {
        data: { results: [{ id: "a2a1" }], totalCount: 1 },
      });
      renderEntry();

      await waitFor(() =>
        expect(replace).toHaveBeenCalledWith(
          "/org1/workspace/ws1/sessions/a2a1",
        ),
      );
    },
  );

  it("shows No sessions yet to an Org Admin who does not own the Workspace", async () => {
    authState.ownsWorkspace = false;
    seedAgent();
    setRead(ANY_KIND_KEY, { data: { results: [], totalCount: 0 } });
    renderEntry();

    expect(await screen.findByText("No sessions yet")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("shows the Session screen's own skeleton while it looks up the latest Session", () => {
    seedAgent();
    renderEntry();

    expect(screen.getByTestId("composer-skeleton")).toBeInTheDocument();
    expect(screen.getAllByTestId("agent-session-column")).toHaveLength(2);
  });

  it("leaves the transcript out of the skeleton for an Agent that was never used", () => {
    seedAgent();
    setRead("agents", {
      data: { results: [{ id: "a1", lastActiveAt: null }] },
    });
    renderEntry();

    expect(screen.getAllByTestId("agent-session-column")).toHaveLength(1);
  });

  it("shows the not-found page when the Agent is not in this Workspace", async () => {
    setRead(AGENT_KEY, { data: null });
    setRead(SESSIONS_KEY, { data: { results: [], totalCount: 0 } });
    renderEntry();

    expect(await screen.findByText("Agent not found")).toBeInTheDocument();
  });
});
