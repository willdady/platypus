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

type Row = { id: string; status: string; a2aClientName?: string | null };
let sessions: Row[] = [];
let deleteResponse: () => Response;
const requests: string[] = [];
const intersect = vi.hoisted(() => ({ reveal: () => {} }));

function row(id: string, over: Partial<Row> = {}): Row {
  return { id, status: "succeeded", ...over };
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
  const matching = sessions.filter(
    (session) => !status || session.status === status,
  );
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
  return { rerender: (next: React.ReactElement) => view.rerender(wrap(next)) };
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

describe("AgentSessionsButton", () => {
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
});
