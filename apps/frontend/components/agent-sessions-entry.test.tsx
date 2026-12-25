import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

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

vi.mock("@/hooks/use-scoped-swr", () => ({
  useScopedSWR: (entity: string) => {
    requested.push(entity);
    const read = reads.get(entity);
    return {
      data: read?.data,
      error: read?.error,
      isLoading: read?.isLoading ?? false,
      mutate: read?.mutate ?? vi.fn(),
    };
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  useParams: () => ({ orgId: "org1", workspaceId: "ws1" }),
}));

vi.mock("@/components/auth-provider", () => ({
  useAuth: () => ({ ownsWorkspace: authState.ownsWorkspace }),
}));

import { AgentSessionsEntry } from "./agent-sessions-entry";

const AGENT_KEY = "agents/a1";
const SESSIONS_KEY = "sessions?agentId=a1&kind=interactive&limit=1";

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
});

describe("AgentSessionsEntry", () => {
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

  it("shows No sessions yet with a History link to an Org Admin who does not own the Workspace", () => {
    authState.ownsWorkspace = false;
    seedAgent();
    setRead(SESSIONS_KEY, { data: { results: [], totalCount: 0 } });
    renderEntry();

    expect(screen.getByText("No sessions yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "History" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/agents/a1/history",
    );
    expect(replace).not.toHaveBeenCalled();
  });

  it("shows the not-found page when the Agent is not in this Workspace", () => {
    setRead(AGENT_KEY, { data: null });
    setRead(SESSIONS_KEY, { data: { results: [], totalCount: 0 } });
    renderEntry();

    expect(screen.getByText("Agent not found")).toBeInTheDocument();
  });
});
