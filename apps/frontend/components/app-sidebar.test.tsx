import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { chatUpdateSchema } from "@platypus/schemas";
import { expectSentBodyToMatchSchema, jsonResponse } from "@/test/test-utils";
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

import { AppSidebar } from "./app-sidebar";
import { chatListEntity, scopedUrl } from "@/lib/api-write";

const CHAT_LIST = "chat?limit=100";

function setRead(
  workspaceId: string,
  entity: string,
  data: unknown,
  error?: unknown,
) {
  reads.set(`${workspaceId}|${entity}`, { data, isLoading: false, error });
}

function chat(id: string, title: string) {
  return {
    id,
    title,
    status: "idle",
    isPinned: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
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

function search(value: string) {
  fireEvent.change(screen.getByRole("searchbox", { name: "Search chats" }), {
    target: { value },
  });
  act(() => {
    vi.advanceTimersByTime(300);
  });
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

describe("AppSidebar New chat", () => {
  it("disables New chat once the workspace is known to have no providers", () => {
    setRead("ws1", "providers", { results: [] });
    renderSidebar();

    expect(
      screen.queryByRole("link", { name: "New chat" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New chat" })).toBeDisabled();
  });

  describe("hint", () => {
    beforeEach(() => {
      // why: Radix opens the tooltip on real timers and measures it
      vi.useRealTimers();
    });

    it.each<[string, Actor, boolean, string]>([
      ["an org admin", "org-admin", false, "Add a provider to start a chat"],
      [
        "a Workspace Owner the providers are delegated to",
        "workspace-owner",
        true,
        "Add a provider to start a chat",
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
        screen.getByTestId("new-chat-hint").focus();
      });

      expect(await screen.findByRole("tooltip")).toHaveTextContent(hint);
    });
  });

  it.each([
    ["loading", LOADING],
    ["errored", { data: undefined, isLoading: false, error: new Error("500") }],
    ["has providers", { data: { results: [{ id: "p1" }] }, isLoading: false }],
  ])("links to the chat page while the providers read is %s", (_, read) => {
    reads.set("ws1|providers", read);
    renderSidebar();

    expect(screen.getByRole("link", { name: "New chat" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/chat",
    );
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});

describe("AppSidebar chat history", () => {
  it("shows a skeleton group until the list first loads", () => {
    seedHeader();
    const { rerender } = renderSidebar();

    expect(
      screen.getByRole("status", { name: "Loading chats" }),
    ).toBeInTheDocument();

    setRead("ws1", CHAT_LIST, { results: [chat("c1", "First chat")] });
    rerender(
      <SidebarProvider>
        <AppSidebar />
      </SidebarProvider>,
    );

    expect(
      screen.queryByRole("status", { name: "Loading chats" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("First chat")).toBeInTheDocument();
  });

  it("shows ListError with a retry when the first load fails", () => {
    seedHeader();
    setRead("ws1", CHAT_LIST, undefined, new Error("500"));
    renderSidebar();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Failed to load chats. 500",
    );
    expect(
      screen.queryByRole("status", { name: "Loading chats" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(swrMutate).toHaveBeenCalledOnce();
    const [matchesKey] = swrMutate.mock.calls[0] as [(key: unknown) => boolean];
    const scope = { orgId: "org1", workspaceId: "ws1" };
    const chatListUrl = (search?: string) =>
      scopedUrl("http://test", chatListEntity({ limit: 100, search }), scope);
    expect(matchesKey(chatListUrl())).toBe(true);
    expect(matchesKey(chatListUrl("zzz"))).toBe(true);
    expect(matchesKey(scopedUrl("http://test", "providers", scope))).toBe(
      false,
    );
  });

  it("shows the error, not the previous query's chats, when a search fails", () => {
    seedHeader();
    setRead("ws1", CHAT_LIST, { results: [chat("c1", "First chat")] });
    setRead("ws1", `${CHAT_LIST}&search=zzz`, undefined, new Error("500"));
    renderSidebar();

    search("zzz");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Failed to load chats. 500",
    );
    expect(screen.queryByText("First chat")).not.toBeInTheDocument();
    expect(screen.queryByText(/No chats match/)).not.toBeInTheDocument();
  });

  it("keeps the chats when a revalidation fails but data is already shown", () => {
    seedHeader();
    const data = { results: [chat("c1", "First chat")] };
    setRead("ws1", CHAT_LIST, data);
    const { rerender } = renderSidebar();
    expect(screen.getByText("First chat")).toBeInTheDocument();

    setRead("ws1", CHAT_LIST, data, new Error("500"));
    rerender(
      <SidebarProvider>
        <AppSidebar />
      </SidebarProvider>,
    );

    expect(screen.getByText("First chat")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("marks an A2A Chat with an icon naming its client", () => {
    seedHeader();
    setRead("ws1", CHAT_LIST, {
      results: [
        {
          ...chat("c1", "Order question"),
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
        name: "Over A2A from Telegram via Hermes Order question",
      }),
    ).toBeInTheDocument();
  });

  it("keeps the last list, without a false no-match, while a search is in flight", () => {
    seedHeader();
    setRead("ws1", CHAT_LIST, { results: [chat("c1", "First chat")] });
    renderSidebar();

    search("zzz");

    expect(screen.getByText("First chat")).toBeInTheDocument();
    expect(screen.queryByText(/No chats match/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: "Loading chats" }),
    ).not.toBeInTheDocument();
  });

  it("reports no matches once the search has resolved empty", () => {
    seedHeader();
    setRead("ws1", CHAT_LIST, { results: [chat("c1", "First chat")] });
    setRead("ws1", `${CHAT_LIST}&search=zzz`, { results: [] });
    renderSidebar();

    search("zzz");

    expect(screen.queryByText("First chat")).not.toBeInTheDocument();
    expect(screen.getByText("No chats match “zzz”")).toBeInTheDocument();
  });

  it("never shows the previous Workspace's chats under a new one", () => {
    seedHeader();
    setRead("ws1", CHAT_LIST, { results: [chat("c1", "Alpha chat")] });
    const { rerender } = renderSidebar();
    expect(screen.getByText("Alpha chat")).toBeInTheDocument();

    params.workspaceId = "ws2";
    rerender(
      <SidebarProvider>
        <AppSidebar />
      </SidebarProvider>,
    );

    expect(screen.queryByText("Alpha chat")).not.toBeInTheDocument();
    expect(
      screen.getByRole("status", { name: "Loading chats" }),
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
      screen.getByRole("navigation", { name: "Chats" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("navigation", { name: "Workspace" }),
    ).not.toBeInTheDocument();
  });

  it("puts the switcher and Workspace rows above New chat and the Chat list", async () => {
    setRead("ws1", "providers", { results: [{ id: "p1" }] });
    setRead("ws1", CHAT_LIST, { results: [chat("c1", "First chat")] });
    renderSidebar();

    const sheet = await openSheet();
    const switcher = within(sheet).getByRole("button", { name: /Acme/ });
    const workspaceNav = within(sheet).getByRole("navigation", {
      name: "Workspace",
    });
    const rows = within(workspaceNav)
      .getAllByRole("link")
      .map((link) => link.textContent?.trim());
    const newChat = within(sheet).getByRole("link", { name: "New chat" });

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
      workspaceNav.compareDocumentPosition(newChat) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      within(sheet).getByRole("searchbox", { name: "Search chats" }),
    ).toBeInTheDocument();
    expect(
      within(sheet).getByRole("link", { name: "First chat" }),
    ).toBeInTheDocument();
  });

  it.each([
    ["a Workspace row", "Boards"],
    ["a Chat", "First chat"],
  ])("closes the sheet when %s is picked", async (_, name) => {
    setRead("ws1", "providers", { results: [{ id: "p1" }] });
    setRead("ws1", CHAT_LIST, { results: [chat("c1", "First chat")] });
    renderSidebar();

    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole("link", { name }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("AppSidebar chat actions", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  const openChatMenu = (title: string) => {
    const trigger = screen.getByRole("button", {
      name: `Actions for ${title}`,
    });
    fireEvent.pointerDown(trigger, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(trigger, { button: 0, pointerId: 1 });
    fireEvent.click(trigger, { button: 0 });
    return screen.getByRole("menu");
  };

  it("orders Edit, Pin, then a destructive Delete", () => {
    seedHeader();
    setRead("ws1", CHAT_LIST, {
      results: [{ ...chat("c1", "First chat"), tags: ["ops"] }],
    });
    renderSidebar();

    const menu = openChatMenu("First chat");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent?.trim()),
    ).toEqual(["Edit", "Pin", "Delete"]);
    expect(
      within(menu).getByRole("menuitem", { name: "Delete" }),
    ).toHaveAttribute("data-variant", "destructive");
    expect(within(menu).queryByText("ops")).not.toBeInTheDocument();
  });

  it("opens Edit chat with only the title field", () => {
    seedHeader();
    setRead("ws1", CHAT_LIST, {
      results: [chat("c1", "First chat")],
    });
    renderSidebar();

    fireEvent.click(
      within(openChatMenu("First chat")).getByRole("menuitem", {
        name: "Edit",
      }),
    );
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText("Title")).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Tags")).not.toBeInTheDocument();
    expect(
      within(dialog).getByText("Update the chat title."),
    ).toBeInTheDocument();
  });

  it("renames a pinned chat sending only the title, leaving pin untouched", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}));
    vi.stubGlobal("fetch", fetchMock);
    seedHeader();
    setRead("ws1", CHAT_LIST, {
      results: [{ ...chat("c1", "First chat"), isPinned: true }],
    });
    renderSidebar();

    fireEvent.click(
      within(openChatMenu("First chat")).getByRole("menuitem", {
        name: "Edit",
      }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Title"), {
      target: { value: "Renamed chat" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            url === "http://test/organizations/org1/workspaces/ws1/chat/c1" &&
            (init as RequestInit)?.method === "PATCH",
        ),
      ).toBe(true),
    );
    const [, init] = fetchMock.mock.calls.find(
      ([url, i]) =>
        url === "http://test/organizations/org1/workspaces/ws1/chat/c1" &&
        (i as RequestInit)?.method === "PATCH",
    ) as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      title: "Renamed chat",
    });
    expect(JSON.parse(init.body as string)).not.toHaveProperty("isPinned");
  });

  it("pins a chat, sending only the pin", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}));
    vi.stubGlobal("fetch", fetchMock);
    seedHeader();
    setRead("ws1", CHAT_LIST, {
      results: [chat("c1", "First chat")],
    });
    renderSidebar();

    fireEvent.click(
      within(openChatMenu("First chat")).getByRole("menuitem", {
        name: "Pin",
      }),
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://test/organizations/org1/workspaces/ws1/chat/c1");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ isPinned: true });
    expect(expectSentBodyToMatchSchema(fetchMock, chatUpdateSchema)).toEqual({
      isPinned: true,
    });
  });

  it("pins a chat first, then renames it with only the title", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}));
    vi.stubGlobal("fetch", fetchMock);
    const bodyOf = (init: RequestInit) =>
      JSON.parse(init.body as string) as {
        isPinned?: boolean;
        title?: string;
      };
    seedHeader();
    setRead("ws1", CHAT_LIST, {
      results: [chat("c1", "First chat")],
    });
    renderSidebar();

    fireEvent.click(
      within(openChatMenu("First chat")).getByRole("menuitem", {
        name: "Pin",
      }),
    );
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([u, i]) =>
            u === "http://test/organizations/org1/workspaces/ws1/chat/c1" &&
            (i as RequestInit)?.method === "PATCH" &&
            bodyOf(i as RequestInit).isPinned === true,
        ),
      ).toBe(true),
    );

    fireEvent.click(
      within(openChatMenu("First chat")).getByRole("menuitem", {
        name: "Edit",
      }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Title"), {
      target: { value: "Renamed chat" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([u, i]) =>
            u === "http://test/organizations/org1/workspaces/ws1/chat/c1" &&
            (i as RequestInit)?.method === "PATCH" &&
            bodyOf(i as RequestInit).title === "Renamed chat",
        ),
      ).toBe(true),
    );

    const renameCall = fetchMock.mock.calls.find(
      ([u, i]) =>
        u === "http://test/organizations/org1/workspaces/ws1/chat/c1" &&
        (i as RequestInit)?.method === "PATCH" &&
        bodyOf(i as RequestInit).title === "Renamed chat",
    ) as [string, RequestInit];
    expect(bodyOf(renameCall[1])).toEqual({
      title: "Renamed chat",
    });
    expect(bodyOf(renameCall[1])).not.toHaveProperty("isPinned");
  });

  it("unpins a chat, sending only the pin", async () => {
    let settle!: () => void;
    const fetchMock = vi.fn<
      (url: string, init: RequestInit) => Promise<Response>
    >(
      () =>
        new Promise((resolve) => {
          settle = () => resolve(jsonResponse(200, {}));
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    seedHeader();
    setRead("ws1", CHAT_LIST, {
      results: [{ ...chat("c1", "First chat"), isPinned: true }],
    });
    renderSidebar();

    expect(screen.getByText("Pinned")).toBeInTheDocument();
    fireEvent.click(
      within(openChatMenu("First chat")).getByRole("menuitem", {
        name: "Unpin",
      }),
    );

    expect(screen.queryByText("Pinned")).not.toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://test/organizations/org1/workspaces/ws1/chat/c1");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ isPinned: false });
    expect(expectSentBodyToMatchSchema(fetchMock, chatUpdateSchema)).toEqual({
      isPinned: false,
    });
    await act(async () => settle());
  });

  it("shows a pin at once and reverts it if refused", async () => {
    let refuse!: () => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise((resolve) => {
            refuse = () => resolve(jsonResponse(403, { error: "Not yours" }));
          }),
      ),
    );
    seedHeader();
    setRead("ws1", CHAT_LIST, { results: [chat("c1", "First chat")] });
    renderSidebar();

    fireEvent.click(
      within(openChatMenu("First chat")).getByRole("menuitem", {
        name: "Pin",
      }),
    );

    expect(screen.getByText("Pinned")).toBeInTheDocument();
    await act(async () => refuse());
    expect(screen.queryByText("Pinned")).not.toBeInTheDocument();
  });

  it("keeps a refused delete in its dialog with the backend's message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse(409, { error: "Chat is busy" })),
    );
    seedHeader();
    setRead("ws1", CHAT_LIST, { results: [chat("c1", "First chat")] });
    renderSidebar();

    fireEvent.click(
      within(openChatMenu("First chat")).getByRole("menuitem", {
        name: "Delete",
      }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Chat is busy",
    );
  });

  it("offers a non-owner no chat actions", () => {
    auth.ownsWorkspace = false;
    seedHeader();
    setRead("ws1", CHAT_LIST, {
      results: [chat("c1", "First chat"), chat("c2", "Second chat")],
    });
    renderSidebar();

    for (const title of ["First chat", "Second chat"]) {
      expect(
        screen.queryByRole("button", { name: `Actions for ${title}` }),
      ).not.toBeInTheDocument();
    }
  });

  it("keeps New chat and the Chat list, with no Artifacts button", () => {
    setRead("ws1", "providers", { results: [{ id: "p1" }] });
    seedHeader();
    setRead("ws1", CHAT_LIST, { results: [chat("c1", "First chat")] });
    renderSidebar();

    expect(
      screen.queryByRole("link", { name: "Artifacts" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New chat" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/chat",
    );
    expect(
      screen.getByRole("link", { name: "First chat" }),
    ).toBeInTheDocument();
  });
});
