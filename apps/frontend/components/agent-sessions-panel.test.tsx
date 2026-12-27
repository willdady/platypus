import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { SWRConfig } from "swr";

const { push, auth } = vi.hoisted(() => ({
  push: vi.fn(),
  auth: { ownsWorkspace: true },
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

vi.mock("@/components/auth-provider", () => ({
  useAuth: () => ({
    user: { id: "u1" },
    isPending: false,
    ownsWorkspace: auth.ownsWorkspace,
  }),
  useBackendUrl: () => "http://test",
}));

vi.mock("@/lib/format-date", () => ({
  formatDate: () => "4 Mar 2026",
  formatDateTime: () => "4 Mar 2026, 8:00 am",
}));

import { SidePanelCoversSessionContext } from "@/hooks/use-side-panel-covers-session";
import {
  AgentSessionsButton,
  AgentSessionsPanel,
} from "./agent-sessions-panel";

const SCOPE = { orgId: "org1", workspaceId: "ws1" };
const BASE = "/org1/workspace/ws1";

type Row = {
  id: string;
  status: string;
  a2aClientName?: string | null;
  delegatedBy?: {
    agentSessionId: string;
    agentId: string;
    agentName: string;
    triggerRunId: string | null;
  };
};
let sessions: Row[] = [];
let deleteResponse: () => Response;
const requests: string[] = [];
const intersect = vi.hoisted(() => ({ reveal: () => {} }));

function row(id: string, over: Partial<Row> = {}): Row {
  return { id, status: "succeeded", ...over };
}

function delegatedRow(
  id: string,
  over: Partial<Row> = {},
  agentName = "Parent Agent",
): Row {
  return row(id, {
    delegatedBy: {
      agentSessionId: "parent-1",
      agentId: "parent-agent",
      agentName,
      triggerRunId: null,
    },
    ...over,
  });
}

function respond(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input));
  requests.push(`${init?.method ?? "GET"} ${url.pathname}${url.search}`);
  if (init?.method === "DELETE") {
    const response = deleteResponse();
    if (response.ok) {
      const id = url.pathname.split("/").at(-1);
      sessions = sessions.filter((session) => session.id !== id);
    }
    return Promise.resolve(response);
  }
  const parentAgentSessionId = url.searchParams.get("parentAgentSessionId");
  if (parentAgentSessionId) {
    return Promise.resolve(Response.json({ results: [], totalCount: 0 }));
  }
  const status = url.searchParams.get("status");
  const kind = url.searchParams.get("kind");
  const matching = sessions
    .filter((session) => {
      if (kind === "delegated") return Boolean(session.delegatedBy);
      if (kind === "interactive") {
        return !session.a2aClientName && !session.delegatedBy;
      }
      if (kind === "a2a") return Boolean(session.a2aClientName);
      return !session.delegatedBy;
    })
    .filter((session) => !status || session.status === status);
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const limit = Number(url.searchParams.get("limit"));
  return Promise.resolve(
    Response.json({
      results: matching.slice(offset, offset + limit).map((session) => ({
        labelText: `Label ${session.id}`,
        createdAt: "2026-03-04T00:00:00.000Z",
        updatedAt: "2026-03-04T00:00:00.000Z",
        lastActiveAt: "2026-03-04T00:00:00.000Z",
        ...session,
      })),
      totalCount: matching.length,
    }),
  );
}

function tray({
  covers = false,
  ...over
}: { covers?: boolean } & Partial<
  Parameters<typeof AgentSessionsPanel>[0]
> = {}) {
  return (
    <SidePanelCoversSessionContext value={covers}>
      <AgentSessionsPanel
        scope={SCOPE}
        agentId="a1"
        agentSessionId="c1"
        isNewSession={false}
        turnInFlight={false}
        onClose={() => {}}
        {...over}
      />
    </SidePanelCoversSessionContext>
  );
}

function button(over: Partial<Parameters<typeof AgentSessionsButton>[0]> = {}) {
  return (
    <AgentSessionsButton
      scope={SCOPE}
      agentId="a1"
      agentSessionId="c1"
      turnInFlight={false}
      pressed={false}
      onClick={() => {}}
      {...over}
    />
  );
}

function renderFresh(ui: React.ReactElement) {
  const cache = new Map();
  const wrap = (children: React.ReactElement) => (
    <SWRConfig value={{ provider: () => cache, dedupingInterval: 0 }}>
      {children}
    </SWRConfig>
  );
  const view = render(wrap(ui));
  return {
    rerender: (next: React.ReactElement) => view.rerender(wrap(next)),
    unmount: () => view.unmount(),
  };
}

beforeEach(() => {
  sessions = [];
  requests.length = 0;
  push.mockClear();
  auth.ownsWorkspace = true;
  deleteResponse = () => Response.json({});
  vi.stubGlobal("fetch", vi.fn(respond));
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect.reveal = () => callback([{ isIntersecting: true }]);
      }
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AgentSessionsPanel", () => {
  it("puts replying Sessions first without repeating them, marks the open one and names A2A clients", async () => {
    sessions = [
      row("c1"),
      row("c2", { status: "running" }),
      row("c3", { a2aClientName: "Telegram" }),
    ];
    renderFresh(tray());

    const replying = await screen.findByRole("list", { name: "Replying now" });
    const recent = await screen.findByRole("list", { name: "Recent" });
    await waitFor(() =>
      expect(within(recent).getAllByRole("listitem")).toHaveLength(2),
    );
    expect(within(replying).getByRole("link")).toHaveTextContent("Label c2");
    expect(
      within(recent).getByRole("link", { name: /Label c1/ }),
    ).toHaveAttribute("aria-current", "page");
    expect(within(recent).getByText("Telegram")).toBeInTheDocument();
  });

  it("names the close control with a tooltip", () => {
    const onClose = vi.fn();
    renderFresh(tray({ onClose }));
    const close = screen.getByRole("button", {
      name: "Close sessions panel",
    });

    act(() => close.focus());

    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "Close sessions panel",
    );
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("leaves Failed and Stopped labels to the Delegated tasks tab", async () => {
    sessions = [row("c1", { status: "failed" })];
    renderFresh(tray());
    await screen.findByRole("link", { name: /Label c1/ });
    expect(screen.queryByText("Failed")).not.toBeInTheDocument();
  });

  it("keeps the tray open on a pick, or closes it when it covers the Session", async () => {
    sessions = [row("c2")];
    const view = renderFresh(tray());
    expect(
      await screen.findByRole("link", { name: /Label c2/ }),
    ).toHaveAttribute("href", `${BASE}/sessions/c2?sessions=a1`);

    view.rerender(tray({ covers: true }));
    expect(screen.getByRole("link", { name: /Label c2/ })).toHaveAttribute(
      "href",
      `${BASE}/sessions/c2`,
    );
  });

  it("loads the next page when the end comes into view, and stops at the last one", async () => {
    sessions = Array.from({ length: 60 }, (_, index) => row(`c${index}`));
    renderFresh(tray());
    await screen.findByRole("button", { name: "Load more" });
    expect(screen.getAllByRole("listitem")).toHaveLength(30);

    act(() => intersect.reveal());

    await waitFor(() =>
      expect(screen.getAllByRole("listitem")).toHaveLength(60),
    );
    expect(
      screen.queryByRole("button", { name: "Load more" }),
    ).not.toBeInTheDocument();
  });

  it("shows an unsaved Session as New session, and an empty state only for a stored one", async () => {
    const view = renderFresh(tray({ isNewSession: true }));
    expect(await screen.findByText("New session")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.queryByText("No sessions yet.")).not.toBeInTheDocument();

    view.rerender(tray());
    expect(screen.getByText("No sessions yet.")).toBeInTheDocument();
  });

  it("reads the list again when a turn starts", async () => {
    sessions = [row("c1")];
    const view = renderFresh(tray());
    await screen.findByRole("link", { name: /Label c1/ });

    sessions = [row("c9"), row("c1")];
    view.rerender(tray({ turnInFlight: true }));

    expect(
      await screen.findByRole("link", { name: /Label c9/ }),
    ).toBeInTheDocument();
  });

  async function confirmDelete(id: string) {
    const trigger = await screen.findByRole("button", {
      name: new RegExp(`^Actions for .*Label ${id}$`),
    });
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(
        /Its files are deleted too\. Artifacts it created are kept\./,
      ),
    ).toBeInTheDocument();
    const button = within(dialog).getByRole("button", { name: "Delete" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    return dialog;
  }

  it("deletes another Session in place", async () => {
    sessions = [row("c1"), row("c2")];
    renderFresh(tray());
    await confirmDelete("c2");

    await waitFor(() =>
      expect(
        screen.queryByRole("link", { name: /Label c2/, hidden: true }),
      ).not.toBeInTheDocument(),
    );
    expect(requests).toContain(
      "DELETE /organizations/org1/workspaces/ws1/sessions/c2",
    );
    expect(push).not.toHaveBeenCalled();
  });

  it("opens the Agent's latest Session, tray still open, after deleting the open one", async () => {
    sessions = [row("c1"), row("c2")];
    renderFresh(tray());
    await confirmDelete("c1");

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        `${BASE}/agents/a1/sessions?sessions=a1`,
      ),
    );
  });

  it("keeps a refused delete in the dialog with the API's message", async () => {
    deleteResponse = () =>
      Response.json(
        { error: "A reply is still being written in this Session" },
        { status: 409 },
      );
    sessions = [row("c1")];
    renderFresh(tray());
    const dialog = await confirmDelete("c1");

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "A reply is still being written in this Session",
    );
    expect(push).not.toHaveBeenCalled();
  });

  it("offers no delete to someone who does not own the Workspace", async () => {
    auth.ownsWorkspace = false;
    sessions = [row("c1")];
    renderFresh(tray());

    await screen.findByRole("link", { name: /Label c1/ });
    expect(
      screen.queryByRole("button", { name: /^Actions for/ }),
    ).not.toBeInTheDocument();
  });
});

describe("AgentSessionsPanel delegated tasks", () => {
  it("shows both tabs with their counts when the Agent has no delegated tasks", async () => {
    sessions = [row("c1"), row("c2")];
    renderFresh(tray({ agentId: "none-delegated" }));
    expect(
      await screen.findByRole("tab", { name: "Sessions 2" }),
    ).toHaveAttribute("aria-selected", "true");
    fireEvent.mouseDown(
      await screen.findByRole("tab", { name: "Delegated tasks 0" }),
      { button: 0 },
    );
    expect(
      await screen.findByText(
        "No other agent has delegated a task to this one yet.",
      ),
    ).toBeInTheDocument();
  });

  it("caps a tab's count at 99+", async () => {
    sessions = [
      row("c1"),
      ...Array.from({ length: 100 }, (_, index) => delegatedRow(`d${index}`)),
    ];
    renderFresh(tray({ agentId: "many-delegated" }));
    expect(
      await screen.findByRole("tab", { name: "Delegated tasks 99+" }),
    ).toBeInTheDocument();
  });

  it("lists delegated tasks newest first under the Delegated tasks tab with their state and asking Agent", async () => {
    sessions = [
      row("c1"),
      delegatedRow("d2", { status: "running" }),
      delegatedRow("d1", { status: "failed" }),
      delegatedRow("d0", { status: "cancelled" }),
    ];
    renderFresh(tray({ agentId: "list-delegated" }));

    const sessionsTab = await screen.findByRole("tab", { name: /^Sessions/ });
    expect(sessionsTab).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByRole("tab", { name: /^Delegated tasks/ }),
    ).toHaveAttribute("aria-selected", "false");

    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Delegated tasks/ }), {
      button: 0,
    });
    const list = await screen.findByRole("list", { name: "Delegated tasks" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(
      within(items[0]).getByRole("link", { name: /Label d2/ }),
    ).toHaveTextContent("from Parent Agent");
    expect(
      within(items[0]).getByRole("img", { name: "Replying" }),
    ).toBeInTheDocument();
    expect(within(items[1]).getByText("Failed")).toBeInTheDocument();
    expect(within(items[2]).getByText("Stopped")).toBeInTheDocument();
    expect(within(items[0]).getByRole("link")).toHaveAttribute(
      "href",
      `${BASE}/sessions/d2?sessions=list-delegated`,
    );
    expect(requests).toContain(
      "GET /organizations/org1/workspaces/ws1/sessions?agentId=list-delegated&kind=delegated&limit=30&offset=0",
    );
  });

  it("opens on Delegated tasks when the open Session is delegated, and keeps the User's choice while open", async () => {
    sessions = [row("c1"), delegatedRow("d1")];
    const view = renderFresh(
      tray({
        agentId: "inline-choice",
        agentSessionId: "d1",
        openSessionIsDelegated: true,
      }),
    );
    expect(
      await screen.findByRole("tab", { name: /^Delegated tasks/ }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      await screen.findByRole("list", { name: "Delegated tasks" }),
    ).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Sessions/ }), {
      button: 0,
    });
    expect(screen.getByRole("tab", { name: /^Sessions/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    view.rerender(
      tray({
        agentId: "inline-choice",
        agentSessionId: "d1",
        openSessionIsDelegated: true,
      }),
    );
    expect(screen.getByRole("tab", { name: /^Sessions/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("remembers the chosen tab across a tray remount until the tray closes", async () => {
    sessions = [row("c1"), delegatedRow("d1")];
    const agent = "remember-choice";
    const first = renderFresh(tray({ agentId: agent }));
    await screen.findByRole("tab", { name: /^Delegated tasks/ });
    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Delegated tasks/ }), {
      button: 0,
    });
    await screen.findByRole("list", { name: "Delegated tasks" });
    first.unmount();

    const second = renderFresh(tray({ agentId: agent, agentSessionId: "c2" }));
    expect(
      await screen.findByRole("tab", { name: /^Delegated tasks/ }),
    ).toHaveAttribute("aria-selected", "true");
    second.unmount();

    const closed = renderFresh(button({ agentId: agent, pressed: false }));
    closed.unmount();

    renderFresh(tray({ agentId: agent }));
    expect(
      await screen.findByRole("tab", { name: /^Sessions/ }),
    ).toHaveAttribute("aria-selected", "true");
  });

  it("polls delegated tasks every 3 seconds while the tab shows a running task, and stops when hidden or finished", async () => {
    sessions = [row("c1"), delegatedRow("d1", { status: "running" })];
    const agent = "poll-agent";
    renderFresh(tray({ agentId: agent }));
    await screen.findByRole("tab", { name: /^Delegated tasks/ });
    const delegatedCalls = () =>
      requests.filter(
        (request) =>
          request.startsWith("GET ") &&
          request.includes(`agentId=${agent}`) &&
          request.includes("kind=delegated"),
      ).length;
    await waitFor(() => expect(delegatedCalls()).toBe(1));

    vi.useFakeTimers();
    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Delegated tasks/ }), {
      button: 0,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(delegatedCalls()).toBe(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(delegatedCalls()).toBe(3);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(delegatedCalls()).toBe(4);

    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Sessions/ }), {
      button: 0,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const stopped = delegatedCalls();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(delegatedCalls()).toBe(stopped);

    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Delegated tasks/ }), {
      button: 0,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    sessions = [row("c1"), delegatedRow("d1", { status: "succeeded" })];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    const finished = delegatedCalls();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(delegatedCalls()).toBe(finished);
  });

  it("keeps a separate scroll position for each tab", async () => {
    sessions = [row("c1"), delegatedRow("d1")];
    renderFresh(tray({ agentId: "scroll-agent" }));
    await screen.findByRole("tab", { name: /^Delegated tasks/ });
    const scroller = screen.getByTestId("agent-sessions-scroll");
    scroller.scrollTop = 100;
    fireEvent.scroll(scroller);

    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Delegated tasks/ }), {
      button: 0,
    });
    await screen.findByRole("list", { name: "Delegated tasks" });
    await waitFor(() => expect(scroller.scrollTop).toBe(0));
    scroller.scrollTop = 250;
    fireEvent.scroll(scroller);

    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Sessions/ }), {
      button: 0,
    });
    await waitFor(() => expect(scroller.scrollTop).toBe(100));

    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Delegated tasks/ }), {
      button: 0,
    });
    await waitFor(() => expect(scroller.scrollTop).toBe(250));
  });

  it("shows an empty Delegated tasks tab after its last task is deleted, and Sessions still pages", async () => {
    sessions = [
      ...Array.from({ length: 60 }, (_, index) => row(`c${index}`)),
      delegatedRow("d1"),
    ];
    renderFresh(
      tray({
        agentId: "last-delegated",
        agentSessionId: "d1",
        openSessionIsDelegated: true,
      }),
    );
    const delegatedList = await screen.findByRole("list", {
      name: "Delegated tasks",
    });
    const trigger = within(delegatedList).getByRole("button", {
      name: /^Actions for .*Label d1$/,
    });
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    const deleteButton = within(dialog).getByRole("button", { name: "Delete" });
    await waitFor(() => expect(deleteButton).toBeEnabled());
    fireEvent.click(deleteButton);

    fireEvent.mouseDown(
      await screen.findByRole("tab", { name: "Sessions 60" }),
      { button: 0 },
    );
    expect(
      await screen.findByRole("tab", { name: "Delegated tasks 0" }),
    ).toBeInTheDocument();
    await screen.findByRole("list", { name: "Recent" });
    await screen.findByRole("button", { name: "Load more" });
    expect(screen.getAllByRole("listitem")).toHaveLength(30);
    act(() => intersect.reveal());
    await waitFor(() =>
      expect(screen.getAllByRole("listitem")).toHaveLength(60),
    );
  });

  it("refreshes the delegated list when its tab is chosen", async () => {
    sessions = [row("c1"), delegatedRow("d1")];
    renderFresh(tray({ agentId: "refresh-delegated" }));
    await screen.findByRole("tab", { name: /^Delegated tasks/ });
    const delegatedCalls = () =>
      requests.filter(
        (request) =>
          request.startsWith("GET ") && request.includes("kind=delegated"),
      ).length;
    await waitFor(() => expect(delegatedCalls()).toBe(1));

    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Delegated tasks/ }), {
      button: 0,
    });
    await waitFor(() => expect(delegatedCalls()).toBe(2));
  });

  it("loads more delegated tasks as the end comes into view", async () => {
    sessions = [
      ...Array.from({ length: 30 }, (_, index) => row(`c${index}`)),
      ...Array.from({ length: 60 }, (_, index) => delegatedRow(`d${index}`)),
    ];
    renderFresh(tray({ openSessionIsDelegated: true }));
    await screen.findByRole("button", { name: "Load more" });
    expect(
      within(
        screen.getByRole("list", { name: "Delegated tasks" }),
      ).getAllByRole("listitem"),
    ).toHaveLength(30);

    act(() => intersect.reveal());
    await waitFor(() =>
      expect(
        within(
          screen.getByRole("list", { name: "Delegated tasks" }),
        ).getAllByRole("listitem"),
      ).toHaveLength(60),
    );
  });

  it("deletes a delegated task and sends the open one to the Agent's page", async () => {
    sessions = [row("c1"), delegatedRow("d1"), delegatedRow("d2")];
    renderFresh(tray({ agentSessionId: "d2", openSessionIsDelegated: true }));
    const trigger = await screen.findByRole("button", {
      name: /^Actions for .*Label d2$/,
    });
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    const deleteButton = within(dialog).getByRole("button", { name: "Delete" });
    await waitFor(() => expect(deleteButton).toBeEnabled());
    fireEvent.click(deleteButton);

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        `${BASE}/agents/a1/sessions?sessions=a1`,
      ),
    );
    expect(requests).toContain(
      "DELETE /organizations/org1/workspaces/ws1/sessions/d2",
    );
  });

  it("disables Delete while a delegated task is running", async () => {
    sessions = [row("c1"), delegatedRow("d1", { status: "running" })];
    renderFresh(tray({ openSessionIsDelegated: true }));
    const trigger = await screen.findByRole("button", {
      name: /^Actions for .*Label d1$/,
    });
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("offers no Delete to someone who does not own the Workspace", async () => {
    auth.ownsWorkspace = false;
    sessions = [row("c1"), delegatedRow("d1")];
    renderFresh(tray({ openSessionIsDelegated: true }));
    await screen.findByRole("list", { name: "Delegated tasks" });
    expect(
      screen.queryByRole("button", { name: /^Actions for/ }),
    ).not.toBeInTheDocument();
  });
});

describe("AgentSessionsButton", () => {
  it("shows no count before the first Session count resolves", async () => {
    sessions = [row("c1")];
    renderFresh(button({ agentId: "pending-agent" }));

    const pending = screen.getByRole("button", {
      name: "Sessions with this agent",
    });
    expect(pending).not.toHaveTextContent("0");
    expect(
      screen.queryByRole("button", { name: "Sessions with this agent, 0" }),
    ).not.toBeInTheDocument();
    await screen.findByRole("button", {
      name: "Sessions with this agent, 1",
    });
  });

  it("does not show another Agent's cached count while its count loads", async () => {
    sessions = [row("c1")];
    const first = renderFresh(button({ agentId: "cache-agent-a" }));
    await screen.findByRole("button", {
      name: "Sessions with this agent, 1",
    });
    first.unmount();

    sessions = [];
    renderFresh(button({ agentId: "cache-agent-b" }));

    expect(
      screen.getByRole("button", { name: "Sessions with this agent" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "Sessions with this agent, 1",
      }),
    ).not.toBeInTheDocument();
    await screen.findByRole("button", {
      name: "Sessions with this agent, 0",
    });
  });

  it("keeps the last count for the same Agent while it reloads", async () => {
    sessions = [row("c1")];
    const first = renderFresh(button({ agentId: "cache-agent-remount" }));
    await screen.findByRole("button", {
      name: "Sessions with this agent, 1",
    });
    first.unmount();

    let release!: () => void;
    const response = new Promise<Response>((resolve) => {
      release = () => resolve(Response.json({ results: [], totalCount: 0 }));
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => response),
    );
    renderFresh(button({ agentId: "cache-agent-remount" }));

    expect(
      screen.getByRole("button", {
        name: "Sessions with this agent, 1",
      }),
    ).toBeInTheDocument();
    release();
    await screen.findByRole("button", {
      name: "Sessions with this agent, 0",
    });
  });

  it("shows the count, capped at 99+, with the full number for screen readers", async () => {
    sessions = Array.from({ length: 120 }, (_, index) => row(`c${index}`));
    renderFresh(button());

    expect(
      await screen.findByRole("button", {
        name: "Sessions with this agent, 120",
      }),
    ).toHaveTextContent("99+");
  });

  it("spins only while another Session is replying", async () => {
    sessions = [row("c1", { status: "running" })];
    const view = renderFresh(button());
    await screen.findByRole("button", { name: "Sessions with this agent, 1" });
    expect(
      screen.queryByTestId("agent-sessions-spinner"),
    ).not.toBeInTheDocument();

    view.rerender(button({ agentSessionId: "c2" }));
    expect(
      await screen.findByTestId("agent-sessions-spinner"),
    ).toBeInTheDocument();
  });

  it("leaves delegated tasks out of its count and spinner", async () => {
    sessions = [
      row("c1"),
      delegatedRow("d1", { status: "running" }),
      delegatedRow("d2"),
    ];
    renderFresh(button());
    expect(
      await screen.findByRole("button", {
        name: "Sessions with this agent, 1",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("agent-sessions-spinner"),
    ).not.toBeInTheDocument();
  });
});
