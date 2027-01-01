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
  formatDate: (value: Date | string) =>
    new Date(value).toISOString().startsWith("2026-03-05")
      ? "5 Mar 2026"
      : "4 Mar 2026",
  formatDateTime: () => "4 Mar 2026, 8:00 am",
}));

import { toastError, toastSuccess } from "@/test/test-utils";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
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
  labelText?: string;
  lastActiveAt?: string;
  triggerName?: string;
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
let renameResponse: ((title: string) => Response | undefined) | undefined;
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

function triggerRow(
  id: string,
  over: Partial<Row> = {},
  triggerName = "Nightly digest",
): Row {
  return row(id, { triggerName, ...over });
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
  const detailId = /\/sessions\/([^/]+)$/.exec(url.pathname)?.[1];
  if ((init?.method ?? "GET") === "GET" && detailId) {
    const session = sessions.find((entry) => entry.id === detailId);
    return Promise.resolve(
      session
        ? Response.json({
            createdAt: "2026-03-04T00:00:00.000Z",
            updatedAt: "2026-03-04T00:00:00.000Z",
            lastActiveAt: "2026-03-04T00:00:00.000Z",
            ...session,
            labelText: session.labelText ?? `Label ${session.id}`,
          })
        : Response.json({ error: "Session not found" }, { status: 404 }),
    );
  }
  if (init?.method === "PATCH") {
    const id = url.pathname.split("/").at(-1);
    const raw = typeof init.body === "string" ? init.body : "{}";
    const body = JSON.parse(raw) as { title?: string };
    const refused = renameResponse?.(body.title ?? "");
    if (refused) return Promise.resolve(refused);
    sessions = sessions.map((session) =>
      session.id === id
        ? { ...session, labelText: body.title ?? session.labelText }
        : session,
    );
    return Promise.resolve(Response.json({ message: "Session updated" }));
  }
  const parentAgentSessionId = url.searchParams.get("parentAgentSessionId");
  if (parentAgentSessionId) {
    return Promise.resolve(Response.json({ results: [], totalCount: 0 }));
  }
  const status = url.searchParams.get("status");
  const kind = url.searchParams.get("kind");
  const automated = (session: Row) =>
    session.triggerName !== undefined ||
    Boolean(session.delegatedBy) ||
    session.a2aClientName !== undefined;
  const matching = sessions
    .filter((session) => {
      if (kind === "delegated") return Boolean(session.delegatedBy);
      if (kind === "trigger_run") return session.triggerName !== undefined;
      if (kind === "a2a") return session.a2aClientName !== undefined;
      if (kind === "automated") return automated(session);
      if (kind === "interactive") {
        return (
          !session.delegatedBy &&
          session.triggerName === undefined &&
          session.a2aClientName === undefined
        );
      }
      return !session.delegatedBy && session.triggerName === undefined;
    })
    .filter((session) => !status || session.status === status);
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const limit = Number(url.searchParams.get("limit"));
  return Promise.resolve(
    Response.json({
      results: matching.slice(offset, offset + limit).map((session) => ({
        createdAt: "2026-03-04T00:00:00.000Z",
        updatedAt: "2026-03-04T00:00:00.000Z",
        lastActiveAt: "2026-03-04T00:00:00.000Z",
        ...(session.triggerName === undefined
          ? { labelText: `Label ${session.id}` }
          : {}),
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
  renameResponse = undefined;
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
  it("puts replying own Sessions first without repeating them, marks the open one and leaves A2A Sessions out", async () => {
    sessions = [
      row("c1"),
      row("c2", { status: "running" }),
      row("c3", { a2aClientName: "Telegram" }),
    ];
    renderFresh(tray());

    const replying = await screen.findByRole("list", { name: "Replying now" });
    const recent = await screen.findByRole("list", { name: "4 Mar 2026" });
    expect(within(recent).getAllByRole("listitem")).toHaveLength(1);
    expect(within(replying).getByRole("link")).toHaveTextContent("Label c2");
    expect(
      within(recent).getByRole("link", { name: /Label c1/ }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      screen.queryByRole("link", { name: /Label c3/ }),
    ).not.toBeInTheDocument();
  });

  it.each([
    { tab: "Sessions", openSessionIsAutomated: false, make: row },
    { tab: "Automated", openSessionIsAutomated: true, make: delegatedRow },
  ])(
    "groups $tab by date without repeating the date on each row",
    async ({ openSessionIsAutomated, make }) => {
      sessions = [
        make("s1", { lastActiveAt: "2026-03-05T00:00:00.000Z" }),
        make("s2"),
        make("s3"),
      ];
      renderFresh(tray({ agentId: "by-date", openSessionIsAutomated }));

      const newer = await screen.findByRole("list", { name: "5 Mar 2026" });
      const older = screen.getByRole("list", { name: "4 Mar 2026" });
      expect(within(newer).getAllByRole("link")).toHaveLength(1);
      expect(within(older).getAllByRole("link")).toHaveLength(2);
      expect(
        screen
          .getAllByRole("heading", { level: 3 })
          .map((heading) => heading.textContent),
      ).toEqual(["5 Mar 2026", "4 Mar 2026"]);
      for (const link of screen.getAllByRole("link"))
        expect(link).not.toHaveTextContent("Mar 2026");
    },
  );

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

  it("leaves Failed and Stopped labels to the Automated tab", async () => {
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

  async function openRowMenuFor(name: RegExp) {
    const trigger = await screen.findByRole("button", {
      name: new RegExp(`^Actions for .*${name.source}`),
    });
    fireEvent.keyDown(trigger, { key: "Enter" });
    return screen.getByRole("menu");
  }

  async function openRenameDialog(id: string) {
    const menu = await openRowMenuFor(new RegExp(`Label ${id}$`));
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent?.trim()),
    ).toEqual(["Rename", "Delete"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Rename" }));
    return screen.getByRole("dialog");
  }

  it("renames a Session from its row menu, keeping the date and refreshing the list", async () => {
    sessions = [row("c1"), row("c2")];
    renderFresh(tray());
    const dialog = await openRenameDialog("c2");

    expect(
      within(dialog).getByRole("heading", { name: "Rename Session" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("Give it a name you'll recognise later."),
    ).toBeInTheDocument();
    const field = within(dialog).getByRole("textbox", { name: "Name" });
    expect(field).toHaveValue("Label c2");
    expect(field).toHaveAttribute("placeholder", "Session name");
    expect((field as HTMLInputElement).maxLength).toBe(120);

    fireEvent.change(field, { target: { value: "Budget review" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(requests).toContain(
        "PATCH /organizations/org1/workspaces/ws1/sessions/c2",
      ),
    );
    expect(toastSuccess).toHaveBeenCalledWith("Session renamed");
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(
      await screen.findByRole("link", { name: /Budget review/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Label c2/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Label c1/ })).toBeInTheDocument();
  });

  it("refreshes the open Session after a rename", async () => {
    function OpenSessionHeading() {
      const { data } = useScopedSWR<{ labelText?: string }>(
        "sessions/c2",
        SCOPE,
      );
      return <h1>Open: {data?.labelText ?? "loading"}</h1>;
    }
    sessions = [row("c1"), row("c2")];
    renderFresh(
      <>
        {tray()}
        <OpenSessionHeading />
      </>,
    );
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "Open: Label c2",
    );
    await openRenameDialog("c2");
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "Budget review" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "Open: Budget review",
      ),
    );
  });

  it("keeps Rename enabled while the Session is replying, while Delete stays disabled", async () => {
    sessions = [row("c1", { status: "running" })];
    renderFresh(tray());
    const menu = await openRowMenuFor(/Label c1$/);

    expect(
      within(menu).getByRole("menuitem", { name: "Rename" }),
    ).toBeEnabled();
    expect(
      within(menu).getByRole("menuitem", { name: "Delete" }),
    ).toHaveAttribute("data-disabled");
  });

  it("keeps the dialog open with the typed text when the rename fails", async () => {
    renameResponse = () =>
      Response.json(
        { error: "This Session's Agent is archived" },
        { status: 409 },
      );
    sessions = [row("c1")];
    renderFresh(tray());
    const dialog = await openRenameDialog("c1");
    const field = within(dialog).getByRole("textbox", { name: "Name" });

    fireEvent.change(field, { target: { value: "Still typed" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "This Session's Agent is archived",
      ),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(field).toHaveValue("Still typed");
  });

  it("offers no Rename while the Session's Agent is archived or detached", async () => {
    sessions = [row("c1")];
    renderFresh(tray({ canRename: false }));
    const menu = await openRowMenuFor(/Label c1$/);

    expect(
      within(menu).queryByRole("menuitem", { name: "Rename" }),
    ).not.toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: "Delete" }),
    ).toBeInTheDocument();
  });

  it("offers no Rename on automated Sessions, delegated tasks or A2A Sessions", async () => {
    sessions = [
      delegatedRow("d1"),
      row("a1", { a2aClientName: "Hermes" }),
      triggerRow("t1"),
    ];
    renderFresh(tray({ openSessionIsAutomated: true }));
    await screen.findByRole("link", { name: /Label d1/ });

    for (const id of ["d1", "a1"]) {
      const menu = await openRowMenuFor(new RegExp(`Label ${id}$`));
      expect(
        within(menu).queryByRole("menuitem", { name: "Rename" }),
      ).not.toBeInTheDocument();
      expect(
        within(menu).getByRole("menuitem", { name: "Delete" }),
      ).toBeInTheDocument();
      fireEvent.keyDown(menu, { key: "Escape" });
    }
    expect(
      screen.queryByRole("button", { name: /Actions for Nightly digest/ }),
    ).not.toBeInTheDocument();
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

describe("AgentSessionsPanel automated", () => {
  const listCalls = (agentId: string, kind = "automated") =>
    requests.filter(
      (request) =>
        request.startsWith("GET ") &&
        request.includes(`agentId=${agentId}`) &&
        request.includes(`kind=${kind}`) &&
        request.includes("limit=30"),
    ).length;

  const selectTab = async (name: RegExp) =>
    fireEvent.mouseDown(await screen.findByRole("tab", { name }), {
      button: 0,
    });

  it("shows both tabs with their counts when the Agent has no automated Sessions", async () => {
    sessions = [row("c1"), row("c2")];
    renderFresh(tray({ agentId: "none-automated" }));
    expect(
      await screen.findByRole("tab", { name: "Sessions 2" }),
    ).toHaveAttribute("aria-selected", "true");
    await selectTab(/^Automated 0$/);
    expect(
      await screen.findByText("No automated sessions yet."),
    ).toBeInTheDocument();
  });

  it("shows the Automated tab's full count past 99", async () => {
    sessions = [
      row("c1"),
      ...Array.from({ length: 100 }, (_, index) => delegatedRow(`d${index}`)),
    ];
    renderFresh(tray({ agentId: "many-automated" }));
    expect(
      await screen.findByRole("tab", { name: "Automated 100" }),
    ).toBeInTheDocument();
  });

  it.each([
    [
      "own",
      [row("c1")],
      { agentSessionId: "c1", openSessionIsAutomated: false },
      /^Sessions 1$/,
    ],
    [
      "delegated",
      [delegatedRow("d1")],
      { agentSessionId: "d1", openSessionIsAutomated: true },
      /^Automated 1$/,
    ],
    [
      "Trigger run",
      [triggerRow("t1")],
      { agentSessionId: "t1", openSessionIsAutomated: true },
      /^Automated 1$/,
    ],
    [
      "A2A",
      [row("a1", { a2aClientName: "Telegram" })],
      { agentSessionId: "a1", openSessionIsAutomated: true },
      /^Automated 1$/,
    ],
  ])(
    "opens on the right tab when the open Session is %s",
    async (label, rows, props, tabName) => {
      sessions = rows;
      renderFresh(tray({ agentId: `open-${label}`, ...props }));
      expect(await screen.findByRole("tab", { name: tabName })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    },
  );

  it("also opens on Automated when the open Session appears in the automated list without the prop", async () => {
    sessions = [triggerRow("t1")];
    renderFresh(tray({ agentId: "open-fallback", agentSessionId: "t1" }));
    expect(
      await screen.findByRole("tab", { name: /^Automated/ }),
    ).toHaveAttribute("aria-selected", "true");
  });

  it("lists Trigger runs, delegated tasks and A2A Sessions together with their source and state, without Delete on a Trigger run", async () => {
    sessions = [
      row("c1"),
      delegatedRow("d2", { status: "running" }),
      triggerRow("t1", { status: "failed" }, "Long nightly digest trigger"),
      row("a2a1", {
        a2aClientName: "Telegram",
        status: "cancelled",
      }),
      delegatedRow("d0"),
    ];
    renderFresh(tray({ agentId: "list-automated" }));

    const sessionsTab = await screen.findByRole("tab", { name: /^Sessions/ });
    expect(sessionsTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: /^Automated/ })).toHaveAttribute(
      "aria-selected",
      "false",
    );

    await selectTab(/^Automated/);
    const list = await screen.findByRole("list", { name: "4 Mar 2026" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(4);

    expect(
      within(items[0]).getByRole("link", { name: /Label d2/ }),
    ).toHaveTextContent("from Parent Agent");
    expect(
      within(items[0]).getByRole("img", { name: "Delegated task" }),
    ).toBeInTheDocument();
    expect(
      within(items[0]).getByRole("img", { name: "Replying" }),
    ).toBeInTheDocument();
    expect(
      within(items[0]).getByRole("button", {
        name: /^Actions for .*Label d2$/,
      }),
    ).toBeInTheDocument();

    const triggerItem = items[1];
    expect(
      within(triggerItem).getByRole("link", {
        name: /Long nightly digest trigger/,
      }),
    ).toBeInTheDocument();
    expect(
      within(triggerItem).getByRole("img", { name: "Trigger run" }),
    ).toBeInTheDocument();
    expect(within(triggerItem).getByText("Failed")).toBeInTheDocument();
    expect(
      within(triggerItem).queryByRole("button", { name: /^Actions for/ }),
    ).not.toBeInTheDocument();

    const a2aItem = items[2];
    expect(
      within(a2aItem).getByRole("link", { name: /Label a2a1/ }),
    ).toHaveTextContent("Telegram");
    expect(
      within(a2aItem).getByRole("img", { name: "Over A2A from Telegram" }),
    ).toBeInTheDocument();
    expect(within(a2aItem).getByText("Stopped")).toBeInTheDocument();
    expect(
      within(a2aItem).getByRole("button", {
        name: /^Actions for .*Label a2a1$/,
      }),
    ).toBeInTheDocument();

    expect(within(items[3]).queryByText("Failed")).not.toBeInTheDocument();
    expect(within(items[3]).queryByText("Stopped")).not.toBeInTheDocument();
    expect(
      within(items[3]).getByRole("button", {
        name: /^Actions for .*Label d0$/,
      }),
    ).toBeInTheDocument();

    expect(requests).toContain(
      "GET /organizations/org1/workspaces/ws1/sessions?agentId=list-automated&kind=automated&limit=1",
    );
    expect(requests).toContain(
      "GET /organizations/org1/workspaces/ws1/sessions?agentId=list-automated&kind=automated&limit=30&offset=0",
    );
  });

  it("offers Trigger runs, Delegated tasks and A2A filters, each loading only its type while the tab count ignores the filter", async () => {
    sessions = [
      row("c1"),
      delegatedRow("d1"),
      triggerRow("t1", {}, "Digest"),
      row("a1", { a2aClientName: "Hermes" }),
    ];
    renderFresh(tray({ agentId: "filter-automated" }));
    await selectTab(/^Automated 3$/);

    const all = await screen.findByRole("button", { name: "All" });
    expect(all).toHaveAttribute("aria-pressed", "true");
    const list = await screen.findByRole("list", { name: "4 Mar 2026" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);

    fireEvent.click(screen.getByRole("button", { name: "Trigger runs" }));
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "4 Mar 2026" })).getAllByRole(
          "listitem",
        ),
      ).toHaveLength(1),
    );
    expect(
      screen.getByRole("button", { name: "Trigger runs" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("tab", { name: "Automated 3" }),
    ).toBeInTheDocument();
    expect(listCalls("filter-automated", "trigger_run")).toBe(1);
    expect(
      within(screen.getByRole("list", { name: "4 Mar 2026" })).getByText(
        /Digest/,
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delegated tasks" }));
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "4 Mar 2026" })).getByText(
          "from Parent Agent",
        ),
      ).toBeInTheDocument(),
    );
    expect(listCalls("filter-automated", "delegated")).toBe(1);
    expect(
      screen.getByRole("tab", { name: "Automated 3" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "A2A" }));
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "4 Mar 2026" })).getByRole(
          "img",
          { name: "Over A2A from Hermes" },
        ),
      ).toBeInTheDocument(),
    );
    expect(listCalls("filter-automated", "a2a")).toBe(1);
    expect(
      screen.getByRole("tab", { name: "Automated 3" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "All" }));
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "4 Mar 2026" })).getAllByRole(
          "listitem",
        ),
      ).toHaveLength(3),
    );
  });

  it("shows an empty state for each filter", async () => {
    sessions = [triggerRow("t1", {}, "Digest")];
    const first = renderFresh(tray({ agentId: "empty-filters" }));
    await selectTab(/^Automated/);
    await screen.findByRole("list", { name: "4 Mar 2026" });

    fireEvent.click(screen.getByRole("button", { name: "Delegated tasks" }));
    expect(
      await screen.findByText(
        "No other agent has delegated a task to this one yet.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "A2A" }));
    expect(await screen.findByText("No A2A sessions yet.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Trigger runs" }));
    await screen.findByText(/Digest/);
    first.unmount();

    sessions = [];
    const empty = renderFresh(tray({ agentId: "empty-all" }));
    await selectTab(/^Automated/);
    expect(
      await screen.findByText("No automated sessions yet."),
    ).toBeInTheDocument();
    empty.unmount();

    sessions = [delegatedRow("d1")];
    renderFresh(tray({ agentId: "empty-trigger" }));
    await selectTab(/^Automated/);
    fireEvent.click(screen.getByRole("button", { name: "Trigger runs" }));
    expect(await screen.findByText("No trigger runs yet.")).toBeInTheDocument();
  });

  it("keeps the User's chosen tab while open and puts a chosen Automated filter back when reopened", async () => {
    sessions = [row("c1"), delegatedRow("d1")];
    const view = renderFresh(
      tray({
        agentId: "inline-choice",
        agentSessionId: "d1",
        openSessionIsAutomated: true,
      }),
    );
    expect(
      await screen.findByRole("tab", { name: /^Automated/ }),
    ).toHaveAttribute("aria-selected", "true");
    await screen.findByRole("list", { name: "4 Mar 2026" });

    await selectTab(/^Sessions/);
    expect(screen.getByRole("tab", { name: /^Sessions/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    view.rerender(
      tray({
        agentId: "inline-choice",
        agentSessionId: "d1",
        openSessionIsAutomated: true,
      }),
    );
    expect(screen.getByRole("tab", { name: /^Sessions/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("records Automated as the chosen tab when a filter is picked while opened on Automated", async () => {
    sessions = [row("c1"), delegatedRow("d1"), triggerRow("t1", {}, "Digest")];
    const agent = "filter-chooses-tab";
    const first = renderFresh(
      tray({
        agentId: agent,
        agentSessionId: "d1",
        openSessionIsAutomated: true,
      }),
    );
    expect(
      await screen.findByRole("tab", { name: /^Automated/ }),
    ).toHaveAttribute("aria-selected", "true");
    fireEvent.click(
      await screen.findByRole("button", { name: "Trigger runs" }),
    );
    await screen.findByText(/Digest/);
    first.unmount();

    renderFresh(tray({ agentId: agent, agentSessionId: "c1" }));
    expect(
      await screen.findByRole("tab", { name: /^Automated/ }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      await screen.findByRole("button", { name: "Trigger runs" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("remembers the chosen tab and filter across a tray remount until the tray closes", async () => {
    sessions = [row("c1"), delegatedRow("d1"), triggerRow("t1", {}, "Digest")];
    const agent = "remember-choice";
    const first = renderFresh(tray({ agentId: agent }));
    await selectTab(/^Automated/);
    fireEvent.click(
      await screen.findByRole("button", { name: "Trigger runs" }),
    );
    await screen.findByText(/Digest/);
    first.unmount();

    const second = renderFresh(tray({ agentId: agent, agentSessionId: "c2" }));
    expect(
      await screen.findByRole("tab", { name: /^Automated/ }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      await screen.findByRole("button", { name: "Trigger runs" }),
    ).toHaveAttribute("aria-pressed", "true");
    await screen.findByText(/Digest/);
    second.unmount();

    const closed = renderFresh(button({ agentId: agent, pressed: false }));
    closed.unmount();

    renderFresh(tray({ agentId: agent }));
    expect(
      await screen.findByRole("tab", { name: /^Sessions/ }),
    ).toHaveAttribute("aria-selected", "true");
    await selectTab(/^Automated/);
    expect(await screen.findByRole("button", { name: "All" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("polls automated Sessions every 3 seconds while the tab shows one running, and stops when hidden or finished", async () => {
    sessions = [row("c1"), delegatedRow("d1", { status: "running" })];
    const agent = "poll-agent";
    renderFresh(tray({ agentId: agent }));
    await screen.findByRole("tab", { name: /^Automated/ });
    await waitFor(() => expect(listCalls(agent)).toBe(1));

    vi.useFakeTimers();
    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Automated/ }), {
      button: 0,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(listCalls(agent)).toBe(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(listCalls(agent)).toBe(3);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(listCalls(agent)).toBe(4);

    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Sessions/ }), {
      button: 0,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const stopped = listCalls(agent);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(listCalls(agent)).toBe(stopped);

    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Automated/ }), {
      button: 0,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    sessions = [row("c1"), delegatedRow("d1", { status: "succeeded" })];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    const finished = listCalls(agent);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(listCalls(agent)).toBe(finished);
  });

  it.each([
    ["All", "Delegated tasks", () => delegatedRow("d2")],
    [
      "Trigger runs",
      "Trigger runs",
      () => triggerRow("t2", {}, "Morning digest"),
    ],
    ["Delegated tasks", "Delegated tasks", () => delegatedRow("d2")],
    ["A2A", "A2A", () => row("a2", { a2aClientName: "Hermes" })],
  ])(
    "keeps the tab's count in step when the list polls under the %s filter",
    async (filterName, buttonName, newRow) => {
      sessions =
        filterName === "Trigger runs"
          ? [row("c1"), triggerRow("t1", { status: "running" })]
          : filterName === "A2A"
            ? [
                row("c1"),
                row("a1", { status: "running", a2aClientName: "Hermes" }),
              ]
            : [row("c1"), delegatedRow("d1", { status: "running" })];
      const agent = `count-sync-${filterName.replaceAll(" ", "-")}`;
      renderFresh(tray({ agentId: agent }));
      const automatedTab = await screen.findByRole("tab", {
        name: "Automated 1",
      });
      await waitFor(() => expect(listCalls(agent)).toBe(1));

      vi.useFakeTimers();
      fireEvent.mouseDown(automatedTab, { button: 0 });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      if (filterName !== "All") {
        fireEvent.click(screen.getByRole("button", { name: buttonName }));
        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });
      }
      expect(
        screen.getByRole("tab", { name: "Automated 1" }),
      ).toBeInTheDocument();

      sessions = [...sessions, newRow()];
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(
        screen.getByRole("tab", { name: "Automated 2" }),
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole("list", { name: "4 Mar 2026" })).getAllByRole(
          "listitem",
        ),
      ).toHaveLength(2);
    },
  );

  it("updates a running automated Session's row when it ends without a reload", async () => {
    sessions = [row("c1"), triggerRow("t1", { status: "running" })];
    renderFresh(tray({ agentId: "row-finishes" }));
    const automatedTab = await screen.findByRole("tab", {
      name: /^Automated/,
    });

    vi.useFakeTimers();
    fireEvent.mouseDown(automatedTab, { button: 0 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const list = screen.getByRole("list", { name: "4 Mar 2026" });
    expect(
      within(list).getByRole("img", { name: "Replying" }),
    ).toBeInTheDocument();

    sessions = [row("c1"), triggerRow("t1", { status: "failed" })];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });

    expect(
      within(list).queryByRole("img", { name: "Replying" }),
    ).not.toBeInTheDocument();
    expect(within(list).getByText("Failed")).toBeInTheDocument();
  });

  it("keeps a separate scroll position for each tab", async () => {
    sessions = [row("c1"), delegatedRow("d1")];
    renderFresh(tray({ agentId: "scroll-agent" }));
    await screen.findByRole("list", { name: "4 Mar 2026" });
    const scroller = screen.getByTestId("agent-sessions-scroll");
    scroller.scrollTop = 100;
    fireEvent.scroll(scroller);

    await selectTab(/^Automated/);
    await screen.findByRole("list", { name: "4 Mar 2026" });
    await waitFor(() => expect(scroller.scrollTop).toBe(0));
    scroller.scrollTop = 250;
    fireEvent.scroll(scroller);

    await selectTab(/^Sessions/);
    await screen.findByRole("list", { name: "4 Mar 2026" });
    await waitFor(() => expect(scroller.scrollTop).toBe(100));

    await selectTab(/^Automated/);
    await screen.findByRole("list", { name: "4 Mar 2026" });
    await waitFor(() => expect(scroller.scrollTop).toBe(250));
  });

  it("shows an empty Automated tab after its last task is deleted, and Sessions still pages", async () => {
    sessions = [
      ...Array.from({ length: 60 }, (_, index) => row(`c${index}`)),
      delegatedRow("d1"),
    ];
    renderFresh(
      tray({
        agentId: "last-delegated",
        agentSessionId: "d1",
        openSessionIsAutomated: true,
      }),
    );
    const automatedList = await screen.findByRole("list", {
      name: "4 Mar 2026",
    });
    const trigger = within(automatedList).getByRole("button", {
      name: /^Actions for .*Label d1$/,
    });
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    const deleteButton = within(dialog).getByRole("button", { name: "Delete" });
    await waitFor(() => expect(deleteButton).toBeEnabled());
    fireEvent.click(deleteButton);

    await screen.findByText("No automated sessions yet.");
    await screen.findByRole("tab", { name: "Sessions 60" });
    await selectTab(/^Sessions/);
    expect(
      await screen.findByRole("tab", { name: "Automated 0" }),
    ).toBeInTheDocument();
    await screen.findByRole("list", { name: "4 Mar 2026" });
    await screen.findByRole("button", { name: "Load more" });
    expect(screen.getAllByRole("listitem")).toHaveLength(30);
    act(() => intersect.reveal());
    await waitFor(() =>
      expect(screen.getAllByRole("listitem")).toHaveLength(60),
    );
  });

  it("refreshes the automated list when its tab is chosen", async () => {
    sessions = [row("c1"), delegatedRow("d1")];
    renderFresh(tray({ agentId: "refresh-automated" }));
    await screen.findByRole("tab", { name: /^Automated/ });
    await waitFor(() => expect(listCalls("refresh-automated")).toBe(1));

    await selectTab(/^Automated/);
    await waitFor(() => expect(listCalls("refresh-automated")).toBe(2));
  });

  it("loads more automated Sessions as the end comes into view", async () => {
    sessions = [
      ...Array.from({ length: 30 }, (_, index) => row(`c${index}`)),
      ...Array.from({ length: 60 }, (_, index) => delegatedRow(`d${index}`)),
    ];
    renderFresh(tray({ openSessionIsAutomated: true }));
    await screen.findByRole("button", { name: "Load more" });
    expect(
      within(screen.getByRole("list", { name: "4 Mar 2026" })).getAllByRole(
        "listitem",
      ),
    ).toHaveLength(30);

    act(() => intersect.reveal());
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "4 Mar 2026" })).getAllByRole(
          "listitem",
        ),
      ).toHaveLength(60),
    );
  });

  it("deletes a delegated task and sends the open one to the Agent's page", async () => {
    sessions = [row("c1"), delegatedRow("d1"), delegatedRow("d2")];
    renderFresh(tray({ agentSessionId: "d2", openSessionIsAutomated: true }));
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

  it("disables Delete while a delegated task or A2A Session is running", async () => {
    sessions = [
      row("c1"),
      delegatedRow("d1", { status: "running" }),
      row("a1", { status: "running", a2aClientName: "Hermes" }),
    ];
    renderFresh(tray({ openSessionIsAutomated: true }));
    for (const name of [
      /^Actions for .*Label d1$/,
      /^Actions for .*Label a1$/,
    ]) {
      const trigger = await screen.findByRole("button", { name });
      fireEvent.keyDown(trigger, { key: "Enter" });
      expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      fireEvent.keyDown(screen.getByRole("menuitem", { name: "Delete" }), {
        key: "Escape",
      });
    }
  });

  it("offers no Delete to someone who does not own the Workspace", async () => {
    auth.ownsWorkspace = false;
    sessions = [
      row("c1"),
      delegatedRow("d1"),
      triggerRow("t1"),
      row("a1", { a2aClientName: "Hermes" }),
    ];
    renderFresh(tray({ openSessionIsAutomated: true }));
    await screen.findByRole("list", { name: "4 Mar 2026" });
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
    const counted = await screen.findByRole("button", {
      name: "Sessions with this agent, 1",
    });
    act(() => counted.focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      /^Sessions with this agent$/,
    );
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

  it("shows the full count past 99", async () => {
    sessions = Array.from({ length: 120 }, (_, index) => row(`c${index}`));
    renderFresh(button());

    expect(
      await screen.findByRole("button", {
        name: "Sessions with this agent, 120",
      }),
    ).toHaveTextContent("120");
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

  it("leaves delegated, Trigger run and A2A Sessions, idle or replying, out of its count and spinner", async () => {
    sessions = [
      row("c1"),
      delegatedRow("d1", { status: "running" }),
      delegatedRow("d2"),
      triggerRow("t1", { status: "running" }),
      row("a1", { status: "running", a2aClientName: "Hermes" }),
      row("a2", { a2aClientName: null }),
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
