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
  scope?: string;
  avatarUrl?: string;
  isPinned?: boolean;
  isHidden?: boolean;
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

  it("marks the Agent on screen active for an open Session, an empty new one, or one being looked up", () => {
    setRead("agents", {
      results: [agent("a1", "Research"), agent("a2", "Writer")],
    });

    state.pathname = "/org1/workspace/ws1/agents/a1/sessions";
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

  it("shows the list to an Org Admin who does not own the Workspace, with no Create link and only Settings in a row menu", () => {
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
    const menu = openAgentMenu("Research");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent?.trim()),
    ).toEqual(["Settings"]);
    fireEvent.keyDown(menu, { key: "Escape" });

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

describe("AppSidebar hidden Agents", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  const hiddenButton = (group: HTMLElement) =>
    within(group).getByRole("button", { name: "Hidden" });

  it("keeps the Hidden section last and collapsed on load, then expands and announces it", () => {
    setRead("agents", {
      results: [
        agent("a1", "Alpha"),
        agent("h2", "Zeta", { isHidden: true }),
        agent("h1", "Beta", { isHidden: true }),
      ],
    });
    renderSidebar();

    const agentsGroup = screen.getByRole("group", { name: "Agents" });
    const hiddenGroup = screen.getByRole("group", { name: "Hidden" });
    expect(
      agentsGroup.compareDocumentPosition(hiddenGroup) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const toggle = hiddenButton(hiddenGroup);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("link", { name: "Beta" }),
    ).not.toBeInTheDocument();

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(
      within(hiddenGroup)
        .getAllByRole("link")
        .map((link) => link.textContent?.trim()),
    ).toEqual(["Beta", "Zeta"]);
  });

  it("starts collapsed even when the open Agent is hidden", () => {
    state.pathname = "/org1/workspace/ws1/agents/h1/sessions";
    setRead("agents", {
      results: [agent("a1", "Alpha"), agent("h1", "Beta", { isHidden: true })],
    });
    renderSidebar();

    const hiddenGroup = screen.getByRole("group", { name: "Hidden" });
    expect(hiddenButton(hiddenGroup)).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("link", { name: "Beta" }),
    ).not.toBeInTheDocument();
  });

  it("leaves out the Hidden section when no Agent is hidden", () => {
    setRead("agents", {
      results: [agent("a1", "Alpha")],
    });
    renderSidebar();

    expect(
      screen.queryByRole("group", { name: "Hidden" }),
    ).not.toBeInTheDocument();
  });

  it("expands the Hidden section with its matches while filtering, and collapses it again when cleared", () => {
    setRead("agents", {
      results: [
        agent("a1", "Alpha"),
        agent("h1", "Beta", { isHidden: true }),
        agent("h2", "Gamma", { isHidden: true }),
      ],
    });
    renderSidebar();

    const input = screen.getByRole("searchbox", { name: "Filter agents" });
    fireEvent.change(input, { target: { value: "bet" } });

    const hiddenGroup = screen.getByRole("group", { name: "Hidden" });
    expect(hiddenButton(hiddenGroup)).toHaveAttribute("aria-expanded", "true");
    expect(
      within(hiddenGroup).getByRole("link", { name: "Beta" }),
    ).toBeInTheDocument();
    expect(within(hiddenGroup).queryByText("Gamma")).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: "" } });

    const collapsed = screen.getByRole("group", { name: "Hidden" });
    expect(hiddenButton(collapsed)).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("link", { name: "Beta" }),
    ).not.toBeInTheDocument();
  });

  it("leaves out a Hidden section with no matches while another list matches", () => {
    setRead("agents", {
      results: [agent("a1", "Alpha"), agent("h1", "Beta", { isHidden: true })],
    });
    renderSidebar();

    fireEvent.change(screen.getByRole("searchbox", { name: "Filter agents" }), {
      target: { value: "alp" },
    });

    expect(screen.getByRole("link", { name: "Alpha" })).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Hidden" }),
    ).not.toBeInTheDocument();
  });

  it("shows No agents match only when neither list matches", () => {
    setRead("agents", {
      results: [agent("a1", "Alpha"), agent("h1", "Beta", { isHidden: true })],
    });
    renderSidebar();

    fireEvent.change(screen.getByRole("searchbox", { name: "Filter agents" }), {
      target: { value: "zzz" },
    });

    expect(screen.getByText("No agents match")).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Hidden" }),
    ).not.toBeInTheDocument();
  });

  it("says All agents are hidden instead of the first-Agent message", () => {
    setRead("agents", {
      results: [agent("h1", "Beta", { isHidden: true })],
    });
    renderSidebar();

    expect(screen.getByText("All agents are hidden")).toBeInTheDocument();
    expect(screen.queryByText("No agents yet")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Create your first agent" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Hidden" })).toBeInTheDocument();
  });

  it("offers an Org Admin only Settings in row menus, not Pin or Hide", () => {
    state.auth = {
      actor: "org-admin",
      ownsWorkspace: false,
      workspaceDelegation: null,
    };
    setRead("agents", {
      results: [agent("a1", "Alpha"), agent("h1", "Beta", { isHidden: true })],
    });
    renderSidebar();

    fireEvent.click(
      hiddenButton(screen.getByRole("group", { name: "Hidden" })),
    );

    expect(screen.getByRole("link", { name: "Beta" })).toBeInTheDocument();
    const items = within(openAgentMenu("Alpha")).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent?.trim())).toEqual(["Settings"]);
  });

  it("links Settings to the Agent's own page, or Organization settings for a Shared Agent the viewer can edit", () => {
    state.auth = { ...state.auth, actor: "org-admin" };
    setRead("agents", {
      results: [
        agent("a1", "Alpha"),
        agent("s1", "Shared", { scope: "organization" }),
      ],
    });
    renderSidebar();

    const alphaMenu = openAgentMenu("Alpha");
    expect(
      within(alphaMenu).getByRole("menuitem", { name: "Settings" }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/agents/a1");
    fireEvent.keyDown(alphaMenu, { key: "Escape" });
    expect(
      within(openAgentMenu("Shared")).getByRole("menuitem", {
        name: "Settings",
      }),
    ).toHaveAttribute("href", "/org1/settings/agents/s1");
  });

  it("leaves Settings out for a Shared Agent the viewer cannot edit", () => {
    setRead("agents", {
      results: [agent("s1", "Shared", { scope: "organization" })],
    });
    renderSidebar();

    const items = within(openAgentMenu("Shared")).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "Pin",
      "Hide",
    ]);
  });

  it("offers Hide on every main-list row, pinned or not", () => {
    setRead("agents", {
      results: [
        agent("a1", "Alpha"),
        agent("p1", "Pinned", { isPinned: true }),
      ],
    });
    renderSidebar();

    const alphaMenu = openAgentMenu("Alpha");
    expect(
      within(alphaMenu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent?.trim()),
    ).toEqual(["Settings", "Pin", "Hide"]);
    fireEvent.keyDown(alphaMenu, { key: "Escape" });
    expect(
      within(openAgentMenu("Pinned"))
        .getAllByRole("menuitem")
        .map((item) => item.textContent?.trim()),
    ).toEqual(["Settings", "Unpin", "Hide"]);
  });

  it("hides an Agent optimistically through the hidden sub-resource", async () => {
    let resolveFetch!: (response: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    setRead("agents", {
      results: [agent("a1", "Alpha"), agent("a2", "Beta")],
    });
    renderSidebar();

    const menu = openAgentMenu("Beta");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Hide" }));

    expect(
      screen.queryByRole("link", { name: "Beta" }),
    ).not.toBeInTheDocument();
    const hiddenGroup = screen.getByRole("group", { name: "Hidden" });
    expect(hiddenButton(hiddenGroup)).toHaveAttribute("aria-expanded", "false");
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/agents/a2/hidden",
      expect.objectContaining({ method: "PUT" }),
    );

    resolveFetch(new Response(JSON.stringify({}), { status: 200 }));
    await waitFor(() => expect(state.mutateAgents).toHaveBeenCalled());
  });

  it("offers Unhide and Pin in the Hidden section, and unhides optimistically", async () => {
    let resolveFetch!: (response: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    setRead("agents", {
      results: [agent("a1", "Alpha"), agent("h1", "Beta", { isHidden: true })],
    });
    renderSidebar();

    fireEvent.click(
      hiddenButton(screen.getByRole("group", { name: "Hidden" })),
    );
    const menu = openAgentMenu("Beta");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent?.trim()),
    ).toEqual(["Settings", "Unhide", "Pin"]);

    fireEvent.click(within(menu).getByRole("menuitem", { name: "Unhide" }));

    expect(screen.getByRole("link", { name: "Beta" })).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Hidden" }),
    ).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/agents/h1/hidden",
      expect.objectContaining({ method: "DELETE" }),
    );

    resolveFetch(new Response(JSON.stringify({}), { status: 200 }));
    await waitFor(() => expect(state.mutateAgents).toHaveBeenCalled());
  });

  it("pins a hidden Agent from the Hidden section and removes the Hidden mark", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({}), { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);
    setRead("agents", {
      results: [agent("a1", "Alpha"), agent("h1", "Beta", { isHidden: true })],
    });
    renderSidebar();

    fireEvent.click(
      hiddenButton(screen.getByRole("group", { name: "Hidden" })),
    );
    fireEvent.click(
      within(openAgentMenu("Beta")).getByRole("menuitem", { name: "Pin" }),
    );

    expect(
      within(screen.getByRole("group", { name: "Pinned" })).getByRole("link", {
        name: "Beta",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Hidden" }),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(state.mutateAgents).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/agents/h1/pin",
      expect.objectContaining({ method: "PUT" }),
    );
  });
});

describe("AppSidebar Hidden section keyboard access", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  it("expands and collapses with the keyboard, announcing its state", async () => {
    setRead("agents", {
      results: [agent("a1", "Alpha"), agent("h1", "Beta", { isHidden: true })],
    });
    renderSidebar();
    const user = setupUser();
    const toggle = within(
      screen.getByRole("group", { name: "Hidden" }),
    ).getByRole("button", { name: "Hidden" });

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    toggle.focus();
    await user.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Beta" })).toBeInTheDocument();

    await user.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("link", { name: "Beta" }),
    ).not.toBeInTheDocument();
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

  it("starts collapsed, sits below Hidden and links each row to its Sessions tray", () => {
    setRead("agents", {
      results: [
        agent("a1", "Research"),
        agent("h1", "Hidden One", { isHidden: true }),
      ],
    });
    setRead("agents?archived=true", { results: [archived] });
    renderSidebar();

    const agentsGroup = screen.getByRole("group", { name: "Agents" });
    const hiddenGroup = screen.getByRole("group", { name: "Hidden" });
    const archivedGroup = screen.getByRole("group", { name: "Archived" });
    expect(
      agentsGroup.compareDocumentPosition(hiddenGroup) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      hiddenGroup.compareDocumentPosition(archivedGroup) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const toggle = within(archivedGroup).getByRole("button", {
      name: "Archived",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Old Agent")).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Old Agent" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/agents/old1/sessions?sessions=old1",
    );
  });

  it("never lists an archived Agent under Hidden or counts it as all hidden", () => {
    setRead("agents", {
      results: [
        agent("a1", "Alpha"),
        agent("h1", "Hidden One", { isHidden: true }),
      ],
    });
    setRead("agents?archived=true", { results: [archived] });
    renderSidebar();

    fireEvent.click(
      within(screen.getByRole("group", { name: "Hidden" })).getByRole(
        "button",
        { name: "Hidden" },
      ),
    );
    const hiddenGroup = screen.getByRole("group", { name: "Hidden" });
    expect(within(hiddenGroup).getByText("Hidden One")).toBeInTheDocument();
    expect(
      within(hiddenGroup).queryByText("Old Agent"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("All agents are hidden")).not.toBeInTheDocument();
  });

  it("shows only the archived section and no all-hidden line when every active Agent is archived away", () => {
    setRead("agents", { results: [] });
    setRead("agents?archived=true", { results: [archived] });
    renderSidebar();

    expect(screen.getByRole("group", { name: "Archived" })).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Hidden" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("All agents are hidden")).not.toBeInTheDocument();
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

  it("refreshes the scope's Session keys after restoring", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ message: "Agent restored" }), {
            status: 200,
          }),
        ),
      ),
    );
    setRead("agents", { results: [] });
    setRead("agents?archived=true", { results: [archived] });
    renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "Archived" }));

    const menu = openAgentMenu("Old Agent");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Restore" }));

    await waitFor(() => expect(state.swrMutate).toHaveBeenCalled());
    const predicate = state.swrMutate.mock.calls[0][0] as (
      key: unknown,
    ) => boolean;
    expect(
      predicate("http://test/organizations/org1/workspaces/ws1/agents/old1"),
    ).toBe(true);
    expect(
      predicate(
        "http://test/organizations/org1/workspaces/ws1/sessions/chat-1",
      ),
    ).toBe(true);
    expect(
      predicate(
        "http://test/organizations/org1/workspaces/ws1/sessions?agentId=old1",
      ),
    ).toBe(true);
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

  it("badges a detached Agent, opens its Sessions tray and leaves out its row menu", () => {
    setRead("agents", { results: [] });
    setRead("agents?archived=true", {
      results: [{ id: "det1", name: "Detached Agent", reason: "detached" }],
    });
    renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "Archived" }));

    expect(
      screen.getByRole("link", { name: /Detached Agent/ }),
    ).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/agents/det1/sessions?sessions=det1",
    );
    expect(screen.getByText("Detached")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Actions for Detached Agent" }),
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

  it("shows the Hidden section in the phone sheet and expands it", async () => {
    setRead("providers", { results: [{ id: "p1" }] });
    setRead("agents", {
      results: [
        agent("a1", "Research"),
        agent("h1", "Beta", { isHidden: true }),
      ],
    });
    renderSidebar();

    fireEvent.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    const sheet = await screen.findByRole("dialog");
    const nav = within(sheet).getByRole("navigation", { name: "Agents" });
    const hiddenGroup = within(nav).getByRole("group", { name: "Hidden" });
    const toggle = within(hiddenGroup).getByRole("button", { name: "Hidden" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await setupUser().click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(
      within(hiddenGroup).getByRole("link", { name: "Beta" }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/agents/h1/sessions");
  });
});
