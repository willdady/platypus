import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { jsonResponse } from "@/test/test-utils";
import type { Actor } from "@/lib/authorization";

const { params, reads, auth, swrMutate } = vi.hoisted(() => ({
  swrMutate: vi.fn(),
  params: { orgId: "org1", workspaceId: "ws1" },
  auth: {
    actor: "org-admin",
    ownsWorkspace: true,
    workspaceDelegation: null as { providerSelfManagement: boolean } | null,
  },
  // why: handed back by reference, as SWR does, so a read's data identity stays stable
  reads: new Map<
    string,
    { data: unknown; isLoading: boolean; error?: unknown }
  >(),
}));

vi.mock("next/navigation", () => ({
  useParams: () => params,
  usePathname: () => `/${params.orgId}/workspace/${params.workspaceId}`,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "http://test",
  useAuth: () => auth,
}));

vi.mock("swr", () => ({
  useSWRConfig: () => ({ mutate: swrMutate }),
}));

const LOADING = { data: undefined, isLoading: true };

vi.mock("@/hooks/use-scoped-swr", () => ({
  useScopedSWR: (entity: string, scope: { workspaceId?: string } | null) =>
    reads.get(`${scope?.workspaceId ?? ""}|${entity}`) ?? LOADING,
}));

vi.mock("@/lib/format-date", () => ({
  formatDate: () => "4 Mar 2026",
  formatDateTime: () => "4 Mar 2026, 8:00 am",
}));

import { AppSidebar } from "./app-sidebar";
import { agentSessionListEntity, scopedUrl } from "@/lib/api-write";

const AGENT_SESSION_LIST = "sessions?limit=100";

function setRead(
  workspaceId: string,
  entity: string,
  data: unknown,
  error?: unknown,
) {
  reads.set(`${workspaceId}|${entity}`, { data, isLoading: false, error });
}

function agentSession(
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

function shown(labelText: string) {
  return `4 Mar 2026 · ${labelText}`;
}

function seedHeader() {
  setRead("", "organizations/org1", { id: "org1", name: "Acme" });
  setRead("", "workspaces", {
    results: [
      { id: "ws1", name: "Alpha", organizationId: "org1" },
      { id: "ws2", name: "Beta", organizationId: "org1" },
    ],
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

// why: useIsMobile and the sidebar both read the 768px breakpoint from here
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

beforeEach(() => {
  vi.useFakeTimers();
  setViewport(false);
  reads.clear();
  swrMutate.mockClear();
  params.workspaceId = "ws1";
  auth.actor = "org-admin";
  auth.ownsWorkspace = true;
  auth.workspaceDelegation = null;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("AppSidebar New session", () => {
  it("disables New session once the workspace is known to have no providers", () => {
    setRead("ws1", "providers", { results: [] });
    renderSidebar();

    expect(
      screen.queryByRole("link", { name: "New session" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New session" })).toBeDisabled();
  });

  describe("hint", () => {
    beforeEach(() => {
      // why: Radix opens the tooltip on real timers and measures it
      vi.useRealTimers();
    });

    it.each<[string, Actor, boolean, string]>([
      ["an org admin", "org-admin", false, "Add a provider to start a session"],
      [
        "a Workspace Owner the providers are delegated to",
        "workspace-owner",
        true,
        "Add a provider to start a session",
      ],
      [
        "a Workspace Owner without the provider delegation",
        "workspace-owner",
        false,
        "Ask an organization admin to add a provider",
      ],
    ])("tells %s why", async (_, actor, delegated, hint) => {
      auth.actor = actor;
      auth.workspaceDelegation = { providerSelfManagement: delegated };
      setRead("ws1", "providers", { results: [] });
      renderSidebar();

      act(() => {
        screen.getByTestId("new-agent-session-hint").focus();
      });

      expect(await screen.findByRole("tooltip")).toHaveTextContent(hint);
    });
  });

  it.each([
    ["loading", LOADING],
    ["errored", { data: undefined, isLoading: false, error: new Error("500") }],
    ["has providers", { data: { results: [{ id: "p1" }] }, isLoading: false }],
  ])("links to the Session page while the providers read is %s", (_, read) => {
    reads.set("ws1|providers", read);
    renderSidebar();

    expect(screen.getByRole("link", { name: "New session" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/sessions",
    );
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});

describe("AppSidebar Session history", () => {
  it("shows a skeleton group until the list first loads", () => {
    seedHeader();
    const { rerender } = renderSidebar();

    expect(
      screen.getByRole("status", { name: "Loading sessions" }),
    ).toBeInTheDocument();

    setRead("ws1", AGENT_SESSION_LIST, {
      results: [agentSession("c1", "First session")],
    });
    rerender(
      <SidebarProvider>
        <AppSidebar />
      </SidebarProvider>,
    );

    expect(
      screen.queryByRole("status", { name: "Loading sessions" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(shown("First session"))).toBeInTheDocument();
  });

  it("shows ListError with a retry when the first load fails", () => {
    seedHeader();
    setRead("ws1", AGENT_SESSION_LIST, undefined, new Error("500"));
    renderSidebar();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Failed to load sessions. 500",
    );
    expect(
      screen.queryByRole("status", { name: "Loading sessions" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(swrMutate).toHaveBeenCalledOnce();
    const [matchesKey] = swrMutate.mock.calls[0] as [(key: unknown) => boolean];
    const scope = { orgId: "org1", workspaceId: "ws1" };
    expect(
      matchesKey(
        scopedUrl("http://test", agentSessionListEntity({ limit: 100 }), scope),
      ),
    ).toBe(true);
    expect(matchesKey(scopedUrl("http://test", "providers", scope))).toBe(
      false,
    );
  });

  it("has no title search box", () => {
    seedHeader();
    renderSidebar();

    expect(
      screen.queryByRole("searchbox", { name: "Search sessions" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the Sessions when a revalidation fails but data is already shown", () => {
    seedHeader();
    const data = { results: [agentSession("c1", "First session")] };
    setRead("ws1", AGENT_SESSION_LIST, data);
    const { rerender } = renderSidebar();
    expect(screen.getByText(shown("First session"))).toBeInTheDocument();

    setRead("ws1", AGENT_SESSION_LIST, data, new Error("500"));
    rerender(
      <SidebarProvider>
        <AppSidebar />
      </SidebarProvider>,
    );

    expect(screen.getByText(shown("First session"))).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows each Session's label from the API", () => {
    seedHeader();
    setRead("ws1", AGENT_SESSION_LIST, {
      results: [
        agentSession("c1", "File session"),
        agentSession("c2", "First line"),
      ],
    });
    renderSidebar();

    expect(screen.getByText(shown("File session"))).toBeInTheDocument();
    expect(screen.getByText(shown("First line"))).toBeInTheDocument();
    expect(screen.queryByText("Pinned")).not.toBeInTheDocument();
  });

  it("renders a normal label's date in the viewer's locale and time zone", () => {
    seedHeader();
    setRead("ws1", AGENT_SESSION_LIST, {
      results: [
        agentSession("c1", "First line", {
          createdAt: "2026-03-03T21:00:00.000Z",
          lastActiveAt: "2026-03-03T21:00:00.000Z",
        }),
      ],
    });
    renderSidebar();

    expect(screen.getByText("4 Mar 2026 · First line")).toBeInTheDocument();
    expect(
      screen.queryByText("2026-03-03 · First line"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("First line")).not.toBeInTheDocument();
  });

  it("marks an A2A Session with an icon naming its client", () => {
    seedHeader();
    setRead("ws1", AGENT_SESSION_LIST, {
      results: [
        {
          ...agentSession("c1", "Order question"),
          a2aClientName: "Telegram via Hermes",
        },
      ],
    });
    renderSidebar();

    expect(
      screen.getByRole("img", { name: "Over A2A from Telegram via Hermes" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: `Over A2A from Telegram via Hermes ${shown("Order question")}`,
      }),
    ).toBeInTheDocument();
  });

  it("never shows the previous Workspace's Sessions under a new one", () => {
    seedHeader();
    setRead("ws1", AGENT_SESSION_LIST, {
      results: [agentSession("c1", "Alpha session")],
    });
    const { rerender } = renderSidebar();
    expect(screen.getByText(shown("Alpha session"))).toBeInTheDocument();

    params.workspaceId = "ws2";
    rerender(
      <SidebarProvider>
        <AppSidebar />
      </SidebarProvider>,
    );

    expect(screen.queryByText(shown("Alpha session"))).not.toBeInTheDocument();
    expect(
      screen.getByRole("status", { name: "Loading sessions" }),
    ).toBeInTheDocument();
  });
});

describe("AppSidebar workspace switcher", () => {
  it("keeps the switcher off the desktop sidebar", () => {
    seedHeader();
    renderSidebar();

    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    expect(screen.queryByText("Acme")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("workspace-name-skeleton"),
    ).not.toBeInTheDocument();
  });

  it("keeps it at the top of the mobile sheet", async () => {
    vi.useRealTimers();
    setViewport(true);
    seedHeader();
    renderSidebar();

    fireEvent.click(screen.getByRole("button", { name: "Toggle sidebar" }));

    expect(await screen.findByText("Acme")).toBeInTheDocument();
    expect(screen.getByText("Alpha")).toBeInTheDocument();
  });
});

describe("AppSidebar mobile sheet", () => {
  beforeEach(() => {
    // why: Radix opens the sheet on real timers
    vi.useRealTimers();
    setViewport(true);
    seedHeader();
  });

  async function openSheet() {
    fireEvent.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    return screen.findByRole("dialog");
  }

  it("labels its navigation distinctly from the Workspace rail", () => {
    setViewport(false);
    renderSidebar();

    expect(
      screen.getByRole("navigation", { name: "Sessions" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("navigation", { name: "Workspace" }),
    ).not.toBeInTheDocument();
  });

  it("puts the switcher and Workspace rows above New session and the Session list", async () => {
    setRead("ws1", "providers", { results: [{ id: "p1" }] });
    setRead("ws1", AGENT_SESSION_LIST, {
      results: [agentSession("c1", "First session")],
    });
    renderSidebar();

    const sheet = await openSheet();
    const switcher = within(sheet).getByRole("button", { name: /Acme/ });
    const workspaceNav = within(sheet).getByRole("navigation", {
      name: "Workspace",
    });
    const rows = within(workspaceNav)
      .getAllByRole("link")
      .map((link) => link.textContent?.trim());
    const newAgentSession = within(sheet).getByRole("link", {
      name: "New session",
    });

    expect(rows).toEqual(["Boards", "Artifacts", "Workspace settings"]);
    expect(
      within(workspaceNav).queryByRole("link", { name: "Home" }),
    ).not.toBeInTheDocument();
    expect(
      within(workspaceNav).getByRole("link", { name: "Boards" }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/boards");
    expect(
      within(workspaceNav).getByRole("link", { name: "Artifacts" }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/artifacts");
    expect(
      switcher.compareDocumentPosition(workspaceNav) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      workspaceNav.compareDocumentPosition(newAgentSession) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      within(sheet).queryByRole("searchbox", { name: "Search sessions" }),
    ).not.toBeInTheDocument();
    expect(
      within(sheet).getByRole("link", { name: shown("First session") }),
    ).toBeInTheDocument();
  });

  it.each([
    ["a Workspace row", "Boards"],
    ["a Session", shown("First session")],
  ])("closes the sheet when %s is picked", async (_, name) => {
    setRead("ws1", "providers", { results: [{ id: "p1" }] });
    setRead("ws1", AGENT_SESSION_LIST, {
      results: [agentSession("c1", "First session")],
    });
    renderSidebar();

    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole("link", { name }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("AppSidebar Session actions", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  const openAgentSessionMenu = (label: string) => {
    const trigger = screen.getByRole("button", {
      name: `Actions for ${label}`,
    });
    fireEvent.pointerDown(trigger, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(trigger, { button: 0, pointerId: 1 });
    fireEvent.click(trigger, { button: 0 });
    return screen.getByRole("menu");
  };

  it("offers only a destructive Delete, with no Edit or Pin", () => {
    seedHeader();
    setRead("ws1", AGENT_SESSION_LIST, {
      results: [agentSession("c1", "First session")],
    });
    renderSidebar();

    const menu = openAgentSessionMenu(shown("First session"));
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent?.trim()),
    ).toEqual(["Delete"]);
    expect(
      within(menu).getByRole("menuitem", { name: "Delete" }),
    ).toHaveAttribute("data-variant", "destructive");
  });

  it("names the Session's label in the delete confirmation", async () => {
    seedHeader();
    setRead("ws1", AGENT_SESSION_LIST, {
      results: [agentSession("c1", "First session")],
    });
    renderSidebar();

    fireEvent.click(
      within(openAgentSessionMenu(shown("First session"))).getByRole(
        "menuitem",
        {
          name: "Delete",
        },
      ),
    );
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(
        `Are you sure you want to delete "${shown("First session")}"? Its files are deleted too. Artifacts it created are kept. This action cannot be undone.`,
      ),
    ).toBeInTheDocument();
  });

  it("keeps a refused delete in its dialog with the backend's message", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(jsonResponse(409, { error: "Session is busy" })),
    );
    seedHeader();
    setRead("ws1", AGENT_SESSION_LIST, {
      results: [agentSession("c1", "First session")],
    });
    renderSidebar();

    fireEvent.click(
      within(openAgentSessionMenu(shown("First session"))).getByRole(
        "menuitem",
        {
          name: "Delete",
        },
      ),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Session is busy",
    );
  });

  it("offers a non-owner no Session actions", () => {
    auth.ownsWorkspace = false;
    seedHeader();
    setRead("ws1", AGENT_SESSION_LIST, {
      results: [
        agentSession("c1", "First session"),
        agentSession("c2", "Second session"),
      ],
    });
    renderSidebar();

    for (const label of ["First session", "Second session"]) {
      expect(
        screen.queryByRole("button", { name: `Actions for ${shown(label)}` }),
      ).not.toBeInTheDocument();
    }
  });

  it("keeps New session and the Session list, with no Artifacts button", () => {
    setRead("ws1", "providers", { results: [{ id: "p1" }] });
    seedHeader();
    setRead("ws1", AGENT_SESSION_LIST, {
      results: [agentSession("c1", "First session")],
    });
    renderSidebar();

    expect(
      screen.queryByRole("link", { name: "Artifacts" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New session" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/sessions",
    );
    expect(
      screen.getByRole("link", { name: shown("First session") }),
    ).toBeInTheDocument();
  });
});
