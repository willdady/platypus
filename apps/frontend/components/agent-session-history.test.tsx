import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

const { reads, cacheMutate, authState } = vi.hoisted(() => ({
  reads: new Map<
    string,
    {
      data?: unknown;
      error?: unknown;
      isLoading?: boolean;
      mutate: ReturnType<typeof vi.fn>;
    }
  >(),
  cacheMutate: vi.fn(),
  authState: { ownsWorkspace: true },
}));

vi.mock("@/hooks/use-scoped-swr", () => ({
  useScopedSWR: (entity: string) => {
    const read = reads.get(entity);
    return {
      data: read?.data,
      error: read?.error,
      isLoading: read?.isLoading ?? false,
      mutate: read?.mutate ?? vi.fn(),
    };
  },
}));

vi.mock("swr", () => ({
  useSWRConfig: () => ({ mutate: cacheMutate }),
}));

vi.mock("@/components/auth-provider", () => ({
  useAuth: () => ({ ownsWorkspace: authState.ownsWorkspace }),
  useBackendUrl: () => "http://test",
}));

vi.mock("@/lib/format-date", () => ({
  formatDate: () => "4 Mar 2026",
  formatDateTime: () => "4 Mar 2026, 8:00 am",
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

vi.mock("next/navigation", async (importOriginal) => {
  const { navigationMock } = await import("@/test/test-utils");
  return {
    ...(await importOriginal<typeof import("next/navigation")>()),
    ...navigationMock,
    useParams: () => ({ orgId: "org1", workspaceId: "ws1" }),
  };
});

import { AgentSessionHistory } from "./agent-session-history";

const AGENT_KEY = "agents/a1";
function sessionsKey(page = 1) {
  return `sessions?agentId=a1&limit=20&offset=${(page - 1) * 20}`;
}

function session(
  id: string,
  labelText: string,
  over: Record<string, unknown> = {},
) {
  return {
    id,
    labelText,
    status: "succeeded",
    createdAt: "2026-03-04T00:00:00.000Z",
    updatedAt: "2026-03-04T00:00:00.000Z",
    lastActiveAt: "2026-03-04T00:00:00.000Z",
    ...over,
  };
}

function setRead(
  key: string,
  read: {
    data?: unknown;
    error?: unknown;
    isLoading?: boolean;
  },
  mutate = vi.fn(),
) {
  reads.set(key, { ...read, mutate });
  return mutate;
}

function seedAgent(agent: unknown = { id: "a1", name: "Agent One" }) {
  setRead(AGENT_KEY, { data: agent });
}

function renderHistory() {
  return render(
    <AgentSessionHistory orgId="org1" workspaceId="ws1" agentId="a1" />,
  );
}

function openRowMenu(name: string) {
  const trigger = screen.getByRole("button", { name: `Actions for ${name}` });
  fireEvent.pointerDown(trigger, { button: 0, pointerId: 1 });
  fireEvent.pointerUp(trigger, { button: 0, pointerId: 1 });
  fireEvent.click(trigger, { button: 0 });
  return screen.getByRole("menu");
}

beforeEach(() => {
  reads.clear();
  cacheMutate.mockReset();
  cacheMutate.mockResolvedValue(undefined);
  authState.ownsWorkspace = true;
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AgentSessionHistory archived Agent", () => {
  it("names and avatars the archived Agent from the archived list, with an Archived badge", () => {
    setRead(AGENT_KEY, { data: null });
    setRead("agents?archived=true", {
      data: {
        results: [{ id: "a1", name: "Retired", reason: "archived" }],
      },
    });
    setRead(sessionsKey(), {
      data: { results: [session("c1", "Old line")], totalCount: 1 },
    });
    renderHistory();

    expect(screen.queryByText("Agent not found")).not.toBeInTheDocument();
    expect(screen.getByText("Retired")).toBeInTheDocument();
    expect(screen.getByText("Archived")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Old line/ })).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /New session/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Settings" }),
    ).not.toBeInTheDocument();
  });
});

describe("AgentSessionHistory detached Agent", () => {
  it("names and avatars the detached Agent with a Detached badge and the attach hint", () => {
    setRead(AGENT_KEY, { data: null });
    setRead("agents?archived=true", {
      data: {
        results: [{ id: "a1", name: "Shared One", reason: "detached" }],
      },
    });
    setRead(sessionsKey(), {
      data: { results: [session("c1", "Old line")], totalCount: 1 },
    });
    renderHistory();

    expect(screen.queryByText("Agent not found")).not.toBeInTheDocument();
    expect(screen.getByText("Shared One")).toBeInTheDocument();
    expect(screen.getByText("Detached")).toBeInTheDocument();
    expect(
      screen.getByText(
        "An organization admin must attach this agent again before it can be used here.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Old line/ })).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "New session" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Settings" }),
    ).not.toBeInTheDocument();
  });
});

describe("AgentSessionHistory list", () => {
  it("shows History with the Agent's avatar and name and links each entry to its Session", () => {
    seedAgent();
    setRead(sessionsKey(), {
      data: {
        results: [session("c1", "First line"), session("c2", "photo.png")],
        totalCount: 2,
      },
    });
    renderHistory();

    expect(
      screen.getByRole("heading", { name: "History" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "Agent One avatar" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Agent One")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "4 Mar 2026 · First line" }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/sessions/c1");
    expect(
      screen.getByRole("link", { name: "4 Mar 2026 · photo.png" }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/sessions/c2");
  });

  it("shows A2A entries with the network icon and the client name or A2A client", () => {
    seedAgent();
    setRead(sessionsKey(), {
      data: {
        results: [
          session("c1", "Order question", { a2aClientName: "Hermes" }),
          session("c2", "Support question", { a2aClientName: null }),
        ],
        totalCount: 2,
      },
    });
    renderHistory();

    expect(
      screen.getByRole("img", { name: "Over A2A from Hermes" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Hermes")).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "Over A2A from A2A client" }),
    ).toBeInTheDocument();
    expect(screen.getByText("A2A client")).toBeInTheDocument();
  });

  it("shows the empty state when the Agent has no Sessions", () => {
    seedAgent();
    setRead(sessionsKey(), { data: { results: [], totalCount: 0 } });
    renderHistory();

    expect(screen.getByText("No sessions yet")).toBeInTheDocument();
  });

  it("shows a loading state before the list arrives", () => {
    seedAgent();
    setRead(sessionsKey(), { data: undefined, isLoading: true });
    renderHistory();

    expect(
      screen.getByRole("status", { name: "Loading sessions" }),
    ).toBeInTheDocument();
  });

  it("shows the failure state with a retry that reloads the list", () => {
    seedAgent();
    const mutate = setRead(sessionsKey(), {
      error: new Error("500"),
      isLoading: false,
    });
    renderHistory();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Failed to load sessions. 500",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mutate).toHaveBeenCalledOnce();
  });

  it("shows a not-found page when the Agent is not in this Workspace", () => {
    seedAgent(null);
    renderHistory();

    expect(screen.getByText("Agent not found")).toBeInTheDocument();
  });
});

describe("AgentSessionHistory paging", () => {
  it("requests the page from the URL and paginates with the existing control", () => {
    window.history.replaceState(null, "", "?page=2");
    seedAgent();
    setRead(sessionsKey(2), {
      data: {
        results: [session("c21", "Page two")],
        totalCount: 45,
      },
    });
    renderHistory();

    expect(
      screen.getByRole("link", { name: "4 Mar 2026 · Page two" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Page 2 of 3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));

    expect(window.location.search).toBe("?page=3");
  });
});

describe("AgentSessionHistory deleting", () => {
  it("lets the Owner delete an entry with the consequence text and revalidates the list", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    seedAgent();
    setRead(sessionsKey(), {
      data: {
        results: [session("c1", "First line")],
        totalCount: 1,
      },
    });
    renderHistory();

    const menu = openRowMenu("4 Mar 2026 · First line");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(
        /Its files are deleted too\. Artifacts it created are kept\./,
      ),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "http://test/organizations/org1/workspaces/ws1/sessions/c1",
    );
    expect(init.method).toBe("DELETE");
    expect(cacheMutate).toHaveBeenCalledOnce();
    const matches = cacheMutate.mock.calls[0]?.[0] as (key: unknown) => boolean;
    expect(
      matches(
        "http://test/organizations/org1/workspaces/ws1/sessions?agentId=a1&limit=20&offset=0",
      ),
    ).toBe(true);
    expect(
      matches("http://test/organizations/org1/workspaces/ws1/sessions/c1"),
    ).toBe(false);
    expect(
      matches(
        "http://test/organizations/org1/workspaces/ws1/agents?archived=true",
      ),
    ).toBe(true);
  });

  it("keeps a refused running-Session delete in the dialog with the API's message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: "A reply is still being written in this Session",
          }),
          { status: 409 },
        ),
      ),
    );
    seedAgent();
    setRead(sessionsKey(), {
      data: {
        results: [session("c1", "First line", { status: "running" })],
        totalCount: 1,
      },
    });
    renderHistory();

    const menu = openRowMenu("4 Mar 2026 · First line");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "A reply is still being written in this Session",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("goes back to the previous page after deleting the last entry on a page", async () => {
    window.history.replaceState(null, "", "?page=2");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(new Response(JSON.stringify({}), { status: 200 })),
    );
    seedAgent();
    setRead(sessionsKey(2), {
      data: {
        results: [session("c21", "Page two")],
        totalCount: 21,
      },
    });
    renderHistory();

    const menu = openRowMenu("4 Mar 2026 · Page two");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Delete" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Delete",
      }),
    );

    await waitFor(() => expect(window.location.search).toBe(""));
  });

  it("offers an Org Admin the list but no delete actions", () => {
    authState.ownsWorkspace = false;
    seedAgent();
    setRead(sessionsKey(), {
      data: {
        results: [session("c1", "First line")],
        totalCount: 1,
      },
    });
    renderHistory();

    expect(
      screen.getByRole("link", { name: "4 Mar 2026 · First line" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "Actions for 4 Mar 2026 · First line",
      }),
    ).not.toBeInTheDocument();
  });
});
