import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  within,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { setupUser } from "@/test/test-utils";

const state = vi.hoisted(() => ({
  params: { orgId: "org1", workspaceId: "ws1" },
  pathname: "/org1/workspace/ws1",
  search: "",
  auth: {
    actor: "workspace-owner",
    ownsWorkspace: true,
    workspaceDelegation: null as { providerSelfManagement: boolean } | null,
  },
  reads: new Map<
    string,
    { data: unknown; isLoading: boolean; error?: unknown }
  >(),
  configs: new Map<string, Record<string, unknown>>(),
  mutateAgents: vi.fn(),
  mutateOther: vi.fn(),
  swrMutate: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useParams: () => state.params,
  usePathname: () => state.pathname,
  useSearchParams: () => new URLSearchParams(state.search),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "http://test",
  useAuth: () => state.auth,
}));

vi.mock("swr", () => ({
  useSWRConfig: () => ({ mutate: state.swrMutate }),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

const LOADING = { data: undefined, isLoading: true };

vi.mock("@/hooks/use-scoped-swr", () => ({
  useScopedSWR: (
    entity: string,
    scope: { workspaceId?: string } | null,
    config?: Record<string, unknown>,
  ) => {
    const key = `${scope?.workspaceId ?? ""}|${entity}`;
    if (config) state.configs.set(key, config);
    const read = state.reads.get(key) ?? LOADING;
    return {
      ...read,
      mutate: key === "ws1|agents" ? state.mutateAgents : state.mutateOther,
    };
  },
}));

import { AppSidebar } from "./app-sidebar";
import {
  AGENT_LIST_IDLE_POLL_INTERVAL_MS,
  AGENT_LIST_POLL_INTERVAL_MS,
} from "@/lib/agent-sidebar";

type SidebarAgent = {
  id: string;
  name: string;
  avatarUrl?: string;
  isPinned?: boolean;
  lastActiveAt?: string | null;
  isRunning?: boolean;
};

function agent(id: string, name: string, over: Partial<SidebarAgent> = {}) {
  return {
    id,
    name,
    scope: "workspace",
    isPinned: false,
    lastActiveAt: null,
    isRunning: false,
    toolSetIds: [],
    skillIds: [],
    subAgentIds: [],
    ...over,
  };
}

function setRead(
  entity: string,
  data: unknown,
  options: { error?: unknown; isLoading?: boolean } = {},
) {
  state.reads.set(`ws1|${entity}`, {
    data,
    isLoading: options.isLoading ?? false,
    error: options.error,
  });
}

function renderSidebar() {
  return render(
    <SidebarProvider>
      <SidebarTrigger />
      <AppSidebar />
    </SidebarProvider>,
  );
}

function sidebarView() {
  return (
    <SidebarProvider>
      <SidebarTrigger />
      <AppSidebar />
    </SidebarProvider>
  );
}

function setViewport(mobile: boolean) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: mobile && query === "(max-width: 767px)",
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
}

function openAgentMenu(name: string) {
  const trigger = screen.getByRole("button", {
    name: `Actions for ${name}`,
  });
  fireEvent.pointerDown(trigger, { button: 0, pointerId: 1 });
  fireEvent.pointerUp(trigger, { button: 0, pointerId: 1 });
  fireEvent.click(trigger, { button: 0 });
  return screen.getByRole("menu");
}

beforeEach(() => {
  vi.useFakeTimers();
  setViewport(false);
  state.reads.clear();
  state.configs.clear();
  state.mutateAgents.mockReset();
  state.mutateAgents.mockResolvedValue(undefined);
  state.mutateOther.mockReset();
  state.swrMutate.mockReset();
  state.params = { orgId: "org1", workspaceId: "ws1" };
  state.pathname = "/org1/workspace/ws1";
  state.search = "";
  state.auth = {
    actor: "workspace-owner",
    ownsWorkspace: true,
    workspaceDelegation: null,
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AppSidebar Agents list", () => {
  it("labels its nav Agents and links each row with the Agent's avatar and name", () => {
    setRead("agents", {
      results: [
        agent("a1", "Research"),
        agent("a2", "Writer", { avatarUrl: "https://example.test/a.png" }),
      ],
    });
    renderSidebar();

    const nav = screen.getByRole("navigation", { name: "Agents" });
    expect(
      screen.queryByRole("navigation", { name: "Sessions" }),
    ).not.toBeInTheDocument();
    const research = within(nav).getByRole("link", { name: "Research" });
    expect(research).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/agents/a1/sessions",
    );
    expect(within(nav).getByRole("link", { name: "Writer" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/agents/a2/sessions",
    );
  });

  it("orders Pinned Agents by name, active ones newest first, then the rest by name", () => {
    setRead("agents", {
      results: [
        agent("r1", "Rest B"),
        agent("a1", "Active Old", {
          lastActiveAt: "2026-03-01T00:00:00.000Z",
        }),
        agent("p1", "Pinned Z", { isPinned: true }),
        agent("r2", "Rest A"),
        agent("a2", "Active New", {
          lastActiveAt: "2026-05-01T00:00:00.000Z",
        }),
        agent("p2", "Pinned A", {
          isPinned: true,
          lastActiveAt: "2026-06-01T00:00:00.000Z",
        }),
      ],
    });
    renderSidebar();

    const nav = screen.getByRole("navigation", { name: "Agents" });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.textContent?.trim()),
    ).toEqual([
      "Pinned A",
      "Pinned Z",
      "Active New",
      "Active Old",
      "Rest A",
      "Rest B",
    ]);
    expect(
      within(within(nav).getByRole("group", { name: "Pinned" })).getByText(
        "Pinned",
      ),
    ).toBeInTheDocument();
    expect(
      within(within(nav).getByRole("group", { name: "Agents" })).getByText(
        "Agents",
      ),
    ).toBeInTheDocument();
  });

  it("leaves out a heading with nothing under it", () => {
    setRead("agents", {
      results: [agent("p1", "Pinned Only", { isPinned: true })],
    });
    renderSidebar();

    expect(screen.getByRole("group", { name: "Pinned" })).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Agents" }),
    ).not.toBeInTheDocument();
  });

  it("marks the Agent on screen active for an open Session, an empty new one, or History", () => {
    setRead("agents", {
      results: [agent("a1", "Research"), agent("a2", "Writer")],
    });

    state.pathname = "/org1/workspace/ws1/agents/a1/history";
    const { rerender } = renderSidebar();
    expect(screen.getByRole("link", { name: "Research" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    state.pathname = "/org1/workspace/ws1/sessions/c1";
    state.reads.set("ws1|sessions/c1", {
      data: { id: "c1", agentId: "a2" },
      isLoading: false,
    });
    rerender(sidebarView());
    expect(screen.getByRole("link", { name: "Writer" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Research" })).not.toHaveAttribute(
      "aria-current",
    );

    state.pathname = "/org1/workspace/ws1/sessions/new-id";
    state.search = "agentId=a1";
    state.reads.set("ws1|sessions/new-id", {
      data: null,
      isLoading: false,
    });
    rerender(sidebarView());
    expect(screen.getByRole("link", { name: "Research" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    state.pathname = "/org1/workspace/ws1/agents/a2/sessions";
    state.search = "";
    rerender(sidebarView());
    expect(screen.getByRole("link", { name: "Writer" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("filters by any part of the name, ignoring case, keeping the order", () => {
    setRead("agents", {
      results: [
        agent("a1", "Research"),
        agent("a2", "Writer"),
        agent("a3", "SEARCH helper"),
      ],
    });
    renderSidebar();

    fireEvent.change(screen.getByRole("searchbox", { name: "Filter agents" }), {
      target: { value: "sear" },
    });
    const nav = screen.getByRole("navigation", { name: "Agents" });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.textContent?.trim()),
    ).toEqual(["Research", "SEARCH helper"]);

    fireEvent.change(screen.getByRole("searchbox", { name: "Filter agents" }), {
      target: { value: "zzz" },
    });
    expect(screen.getByText("No agents match")).toBeInTheDocument();
  });

  it("shows the replying spinner and polls every 3 seconds while an Agent runs, else every 30 seconds", () => {
    setRead("agents", {
      results: [agent("a1", "Research", { isRunning: true })],
    });
    const { rerender } = renderSidebar();

    expect(screen.getByRole("img", { name: "Replying" })).toBeInTheDocument();
    const refreshInterval = state.configs.get("ws1|agents")
      ?.refreshInterval as (latest: unknown) => number;
    expect(refreshInterval({ results: [{ isRunning: true }] })).toBe(
      AGENT_LIST_POLL_INTERVAL_MS,
    );

    setRead("agents", {
      results: [agent("a1", "Research", { isRunning: false })],
    });
    rerender(sidebarView());
    expect(
      screen.queryByRole("img", { name: "Replying" }),
    ).not.toBeInTheDocument();
    expect(refreshInterval({ results: [{ isRunning: false }] })).toBe(
      AGENT_LIST_IDLE_POLL_INTERVAL_MS,
    );
  });

  it("shows the existing message asking for a Provider when there is none", () => {
    state.auth = {
      actor: "workspace-owner",
      ownsWorkspace: true,
      workspaceDelegation: { providerSelfManagement: true },
    };
    setRead("providers", { results: [] });
    setRead("agents", { results: [] });
    renderSidebar();

    expect(
      screen.getByText("Add a provider to start a session"),
    ).toBeInTheDocument();
    expect(screen.queryByText("No agents yet")).not.toBeInTheDocument();
  });

  it("asks an Owner without Provider management to ask an Org Admin", () => {
    state.auth = {
      actor: "workspace-owner",
      ownsWorkspace: true,
      workspaceDelegation: { providerSelfManagement: false },
    };
    setRead("providers", { results: [] });
    renderSidebar();

    expect(
      screen.getByText("Ask an organization admin to add a provider"),
    ).toBeInTheDocument();
  });

  it("shows No agents yet with a Create your first agent link for the Owner", () => {
    setRead("providers", { results: [{ id: "p1" }] });
    setRead("agents", { results: [] });
    renderSidebar();

    expect(screen.getByText("No agents yet")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Create your first agent" }),
    ).toHaveAttribute("href", "/org1/workspace/ws1");
  });

  it("shows the list to an Org Admin who does not own the Workspace, with no Create link or row menu", () => {
    state.auth = {
      actor: "org-admin",
      ownsWorkspace: false,
      workspaceDelegation: null,
    };
    setRead("providers", { results: [{ id: "p1" }] });
    setRead("agents", {
      results: [agent("a1", "Research")],
    });
    const { rerender } = renderSidebar();

    expect(screen.getByRole("link", { name: "Research" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Actions for Research" }),
    ).not.toBeInTheDocument();

    setRead("agents", { results: [] });
    rerender(sidebarView());
    expect(screen.getByText("No agents yet")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Create your first agent" }),
    ).not.toBeInTheDocument();
  });

  it("shows the loading skeleton then the list, and a retry when the first read fails", () => {
    const { rerender } = renderSidebar();
    expect(
      screen.getByRole("status", { name: "Loading agents" }),
    ).toBeInTheDocument();

    state.reads.set("ws1|agents", {
      data: undefined,
      isLoading: false,
      error: new Error("500"),
    });
    rerender(sidebarView());
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Failed to load agents. 500",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(state.mutateAgents).toHaveBeenCalledOnce();
  });
});

describe("AppSidebar pinning", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  it("lets the Owner pin an Agent optimistically and revalidates the list", async () => {
    let resolveFetch!: (response: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    setRead("agents", {
      results: [agent("a1", "Beta"), agent("a2", "Alpha")],
    });
    renderSidebar();

    const menu = openAgentMenu("Beta");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Pin" }));

    expect(screen.getByRole("group", { name: "Pinned" })).toHaveTextContent(
      "Beta",
    );
    expect(screen.getByRole("link", { name: "Beta" })).toBeInTheDocument();
    resolveFetch(new Response(JSON.stringify({}), { status: 200 }));
    await waitFor(() => expect(state.mutateAgents).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/agents/a1/pin",
      expect.objectContaining({ method: "PUT" }),
    );
  });

  it("offers Unpin for a pinned Agent and sends DELETE", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({}), { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);
    setRead("agents", {
      results: [agent("a1", "Pinned", { isPinned: true })],
    });
    renderSidebar();

    const menu = openAgentMenu("Pinned");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Unpin" }));
    await waitFor(() => expect(state.mutateAgents).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/agents/a1/pin",
      expect.objectContaining({ method: "DELETE" }),
    );
  });
});

describe("AppSidebar Archived section", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  const archived = {
    id: "old1",
    name: "Old Agent",
    reason: "archived",
  };

  it("is absent when no Agent is archived", () => {
    setRead("agents", { results: [agent("a1", "Research")] });
    setRead("agents?archived=true", { results: [] });
    renderSidebar();

    expect(
      screen.queryByRole("button", { name: "Archived" }),
    ).not.toBeInTheDocument();
  });

  it("starts collapsed, lists archived Agents at the bottom and links each to History", async () => {
    setRead("agents", { results: [agent("a1", "Research")] });
    setRead("agents?archived=true", { results: [archived] });
    renderSidebar();

    const toggle = screen.getByRole("button", { name: "Archived" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Old Agent")).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Old Agent" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/agents/old1/history",
    );
  });

  it("lets the Owner restore an archived Agent from its row menu", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ message: "Agent restored" }), {
          status: 200,
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    setRead("agents", { results: [] });
    setRead("agents?archived=true", { results: [archived] });
    renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "Archived" }));

    const menu = openAgentMenu("Old Agent");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Restore" }));

    await waitFor(() => expect(state.mutateAgents).toHaveBeenCalled());
    expect(state.mutateOther).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/agents/old1/archive",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("offers no Restore to someone who is not the Workspace Owner", () => {
    state.auth.ownsWorkspace = false;
    state.auth.actor = "org-admin";
    setRead("agents", { results: [] });
    setRead("agents?archived=true", { results: [archived] });
    renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "Archived" }));

    expect(screen.getByText("Old Agent")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Actions for Old Agent" }),
    ).not.toBeInTheDocument();
  });
});

describe("AppSidebar mobile sheet", () => {
  beforeEach(() => {
    vi.useRealTimers();
    setViewport(true);
  });

  it("shows the Agents list in the sheet and closes it when an Agent is opened", async () => {
    setRead("providers", { results: [{ id: "p1" }] });
    setRead("agents", {
      results: [agent("a1", "Research")],
    });
    renderSidebar();

    fireEvent.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    const sheet = await screen.findByRole("dialog");
    const nav = within(sheet).getByRole("navigation", { name: "Agents" });
    const link = within(nav).getByRole("link", { name: "Research" });
    expect(link).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/agents/a1/sessions",
    );
    link.focus();
    expect(link).toHaveFocus();

    await setupUser().keyboard("{Enter}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
