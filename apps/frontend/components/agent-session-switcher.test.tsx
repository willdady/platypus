import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

const { reads, configs } = vi.hoisted(() => ({
  reads: new Map<
    string,
    {
      data?: unknown;
      error?: unknown;
      isLoading?: boolean;
      mutate: ReturnType<typeof vi.fn>;
    }
  >(),
  configs: new Map<string, Record<string, unknown>>(),
}));

vi.mock("@/hooks/use-scoped-swr", () => ({
  useScopedSWR: (
    entity: string,
    scope: unknown,
    config?: Record<string, unknown>,
  ) => {
    if (scope) configs.set(entity, config ?? {});
    const read = reads.get(entity);
    return {
      data: read?.data,
      error: read?.error,
      isLoading: read?.isLoading ?? false,
      mutate: read?.mutate ?? vi.fn(),
    };
  },
}));

vi.mock("@/lib/format-date", () => ({
  formatDate: () => "4 Mar 2026",
  formatDateTime: () => "4 Mar 2026, 8:00 am",
}));

import { AgentSessionSwitcher } from "./agent-session-switcher";

const RUNNING_KEY =
  "sessions?agentId=a1&kind=interactive&status=running&limit=100";
const RECENT_KEY = "sessions?agentId=a1&kind=interactive&limit=20";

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

function setRead(key: string, data: unknown, mutate = vi.fn()) {
  reads.set(key, { data, isLoading: false, mutate });
  return mutate;
}

function openMenu(name = "Sessions") {
  const trigger = screen.getByRole("button", { name });
  fireEvent.pointerDown(trigger, { button: 0, pointerId: 1 });
  fireEvent.pointerUp(trigger, { button: 0, pointerId: 1 });
  fireEvent.click(trigger, { button: 0 });
  return screen.getByRole("menu");
}

function renderSwitcher(over: Record<string, unknown> = {}) {
  return render(
    <AgentSessionSwitcher
      orgId="org1"
      workspaceId="ws1"
      agentId="a1"
      currentSession={{ id: "c1", label: "4 Mar 2026 · Current" }}
      {...over}
    />,
  );
}

beforeEach(() => {
  reads.clear();
  configs.clear();
});

describe("AgentSessionSwitcher groups", () => {
  it("shows the current Session, other running ones, up to five recent, and History last without repeats", () => {
    setRead(RUNNING_KEY, {
      results: [
        session("c1", "Current", { status: "running" }),
        session("c2", "Running one", { status: "running" }),
        session("c3", "Running two", { status: "running" }),
      ],
    });
    setRead(RECENT_KEY, {
      results: [
        session("c1", "Current"),
        session("c2", "Running one"),
        session("c4", "Recent one"),
        session("c5", "Recent two"),
        session("c6", "Recent three"),
        session("c7", "Recent four"),
        session("c8", "Recent five"),
        session("c9", "Too old"),
      ],
    });
    renderSwitcher();

    const menu = openMenu();
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "4 Mar 2026 · Current",
      "4 Mar 2026 · Running one",
      "4 Mar 2026 · Running two",
      "4 Mar 2026 · Recent one",
      "4 Mar 2026 · Recent two",
      "4 Mar 2026 · Recent three",
      "4 Mar 2026 · Recent four",
      "4 Mar 2026 · Recent five",
      "History",
    ]);
    expect(items[0]).toHaveAttribute("aria-current", "page");
    expect(within(menu).getByText("Replying now")).toBeInTheDocument();
    expect(within(menu).getByText("Recent")).toBeInTheDocument();
    expect(within(menu).queryByText(/Too old/)).not.toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: "History" }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/agents/a1/history");

    expect(items[0]).not.toHaveAttribute("href");
  });

  it("leaves out empty headings and shows no spinner without other running Sessions", () => {
    setRead(RUNNING_KEY, {
      results: [session("c1", "Current", { status: "running" })],
    });
    setRead(RECENT_KEY, {
      results: [session("c1", "Current"), session("c2", "Older")],
    });
    renderSwitcher();

    expect(
      screen.getByRole("button", { name: "Sessions" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("agent-session-switcher-spinner"),
    ).not.toBeInTheDocument();

    const menu = openMenu();
    expect(within(menu).queryByText("Replying now")).not.toBeInTheDocument();
    expect(within(menu).getByText("Recent")).toBeInTheDocument();
  });

  it("shows the spinner while the Replying now group has entries", () => {
    setRead(RUNNING_KEY, {
      results: [
        session("c1", "Current"),
        session("c2", "Running one", { status: "running" }),
      ],
    });
    setRead(RECENT_KEY, { results: [] });
    renderSwitcher();

    expect(
      screen.getByTestId("agent-session-switcher-spinner"),
    ).toBeInTheDocument();
  });

  it("shows New session for an empty new Session", () => {
    setRead(RUNNING_KEY, { results: [] });
    setRead(RECENT_KEY, { results: [session("c2", "Older")] });
    renderSwitcher({
      currentSession: { id: "new-id", label: "New session" },
    });

    const menu = openMenu();
    const current = within(menu).getAllByRole("menuitem")[0];
    expect(current).toHaveTextContent("New session");
    expect(current).toHaveAttribute("aria-current", "page");
    expect(current).not.toHaveAttribute("href");
  });

  it("on an A2A Session shows it and leaves the groups to the User's own Sessions", () => {
    setRead(RUNNING_KEY, {
      results: [session("own-running", "Own running", { status: "running" })],
    });
    setRead(RECENT_KEY, {
      results: [session("own-recent", "Own recent")],
    });
    renderSwitcher({
      currentSession: {
        id: "a2a-session",
        label: "4 Mar 2026 · Client question",
        isA2A: true,
      },
    });

    expect(configs.has(RUNNING_KEY)).toBe(true);
    expect(configs.has(RECENT_KEY)).toBe(true);
    const menu = openMenu();
    expect(
      within(menu).getByRole("img", { name: "Over A2A from A2A client" }),
    ).toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", {
        name: /Client question/,
      }),
    ).toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: /Own running/ }),
    ).toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: /Own recent/ }),
    ).toBeInTheDocument();
  });

  it("opens from the keyboard and closes with Escape", () => {
    setRead(RUNNING_KEY, { results: [] });
    setRead(RECENT_KEY, { results: [session("c2", "Older")] });
    renderSwitcher();

    const trigger = screen.getByRole("button", { name: "Sessions" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("does not keep the previous Agent's Sessions when the Agent changes", () => {
    const a1Running =
      "sessions?agentId=a1&kind=interactive&status=running&limit=100";
    const a1Recent = "sessions?agentId=a1&kind=interactive&limit=20";
    const a2Running =
      "sessions?agentId=a2&kind=interactive&status=running&limit=100";
    const a2Recent = "sessions?agentId=a2&kind=interactive&limit=20";
    setRead(a1Running, { results: [] });
    setRead(a1Recent, { results: [session("a1-old", "A1 old")] });
    const view = renderSwitcher();
    openMenu();
    expect(
      within(screen.getByRole("menu")).getByRole("menuitem", {
        name: /A1 old/,
      }),
    ).toBeInTheDocument();

    setRead(a2Running, { results: [] });
    setRead(a2Recent, { results: [session("a2-new", "A2 new")] });
    view.rerender(
      <AgentSessionSwitcher
        orgId="org1"
        workspaceId="ws1"
        agentId="a2"
        currentSession={{ id: "new-id", label: "New session" }}
      />,
    );

    const menu = screen.getByRole("menu");
    expect(
      within(menu).queryByRole("menuitem", { name: /A1 old/ }),
    ).not.toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: /A2 new/ }),
    ).toBeInTheDocument();
    expect(configs.get(a2Running)).not.toHaveProperty("keepPreviousData");
    expect(configs.get(a2Recent)).not.toHaveProperty("keepPreviousData");
  });

  it("labels a file-only Session beside its last-active date", () => {
    setRead(RUNNING_KEY, { results: [] });
    setRead(RECENT_KEY, {
      results: [session("c2", "photo.png")],
    });
    renderSwitcher({
      currentSession: { id: "new-id", label: "New session" },
    });

    const menu = openMenu();
    expect(
      within(menu).getByText("4 Mar 2026 · photo.png"),
    ).toBeInTheDocument();
  });
});

describe("AgentSessionSwitcher refresh", () => {
  it("polls both requests while any listed Session runs and stops when it stops", () => {
    const running = {
      results: [session("c2", "Running", { status: "running" })],
    };
    setRead(RUNNING_KEY, running);
    setRead(RECENT_KEY, { results: [session("c2", "Running")] });
    const view = renderSwitcher();

    const runningConfig = configs.get(RUNNING_KEY);
    const recentConfig = configs.get(RECENT_KEY);
    expect(runningConfig?.refreshInterval).toBeTypeOf("function");
    expect(recentConfig?.refreshInterval).toBeTypeOf("function");
    expect(
      (runningConfig?.refreshInterval as (latest: unknown) => number)(running),
    ).toBe(3000);

    setRead(RUNNING_KEY, { results: [session("c2", "Done")] });
    setRead(RECENT_KEY, { results: [session("c2", "Done")] });
    view.rerender(
      <AgentSessionSwitcher
        orgId="org1"
        workspaceId="ws1"
        agentId="a1"
        currentSession={{ id: "c1", label: "4 Mar 2026 · Current" }}
      />,
    );

    const stopped = configs.get(RUNNING_KEY)?.refreshInterval as (
      latest: unknown,
    ) => number;
    expect(stopped(undefined)).toBe(0);
  });

  it("refreshes both requests when a turn starts and when it ends", () => {
    const mutateRunning = setRead(RUNNING_KEY, { results: [] });
    const mutateRecent = setRead(RECENT_KEY, { results: [] });
    const view = renderSwitcher({ turnInFlight: false });
    expect(mutateRunning).not.toHaveBeenCalled();
    expect(mutateRecent).not.toHaveBeenCalled();

    view.rerender(
      <AgentSessionSwitcher
        orgId="org1"
        workspaceId="ws1"
        agentId="a1"
        currentSession={{ id: "c1", label: "4 Mar 2026 · Current" }}
        turnInFlight
      />,
    );
    expect(mutateRunning).toHaveBeenCalledTimes(1);
    expect(mutateRecent).toHaveBeenCalledTimes(1);

    view.rerender(
      <AgentSessionSwitcher
        orgId="org1"
        workspaceId="ws1"
        agentId="a1"
        currentSession={{ id: "c1", label: "4 Mar 2026 · Current" }}
        turnInFlight={false}
      />,
    );
    expect(mutateRunning).toHaveBeenCalledTimes(2);
    expect(mutateRecent).toHaveBeenCalledTimes(2);
  });

  it("moves a Session between Replying now and Recent as it starts and stops replying, without a reload", () => {
    setRead(RUNNING_KEY, { results: [] });
    setRead(RECENT_KEY, {
      results: [session("c2", "Task")],
    });
    const view = renderSwitcher();
    openMenu();

    let menu = screen.getByRole("menu");
    expect(within(menu).queryByText("Replying now")).not.toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: /Task/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("agent-session-switcher-spinner"),
    ).not.toBeInTheDocument();

    setRead(RUNNING_KEY, {
      results: [session("c2", "Task", { status: "running" })],
    });
    setRead(RECENT_KEY, {
      results: [session("c2", "Task", { status: "running" })],
    });
    view.rerender(
      <AgentSessionSwitcher
        orgId="org1"
        workspaceId="ws1"
        agentId="a1"
        currentSession={{ id: "c1", label: "4 Mar 2026 · Current" }}
      />,
    );

    menu = screen.getByRole("menu");
    expect(within(menu).getByText("Replying now")).toBeInTheDocument();
    expect(within(menu).queryByText("Recent")).not.toBeInTheDocument();
    expect(
      within(menu).getAllByRole("menuitem", { name: /Task/ }),
    ).toHaveLength(1);
    expect(
      screen.getByTestId("agent-session-switcher-spinner"),
    ).toBeInTheDocument();

    setRead(RUNNING_KEY, { results: [] });
    setRead(RECENT_KEY, {
      results: [session("c2", "Task")],
    });
    view.rerender(
      <AgentSessionSwitcher
        orgId="org1"
        workspaceId="ws1"
        agentId="a1"
        currentSession={{ id: "c1", label: "4 Mar 2026 · Current" }}
      />,
    );

    menu = screen.getByRole("menu");
    expect(within(menu).queryByText("Replying now")).not.toBeInTheDocument();
    expect(within(menu).getByText("Recent")).toBeInTheDocument();
    expect(
      screen.queryByTestId("agent-session-switcher-spinner"),
    ).not.toBeInTheDocument();
  });
});
