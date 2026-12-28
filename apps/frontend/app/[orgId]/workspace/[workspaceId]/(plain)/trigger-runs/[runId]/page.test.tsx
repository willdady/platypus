import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Suspense } from "react";
import type { RunEvent, TriggerRunDetail } from "@platypus/schemas";

const state = {
  responses: [] as { run: TriggerRunDetail; events: RunEvent[] }[],
  urls: [] as string[],
  config: undefined as Record<string, unknown> | undefined,
  data: undefined as unknown,
  error: undefined as Error | undefined,
  isLoading: false,
  mutate: vi.fn(),
  key: null as string | null,
  fetcher: undefined as ((url: string) => Promise<unknown>) | undefined,
  agents: [] as { id: string; name: string }[],
  archivedAgents: [] as { id: string; name: string; reason: string }[],
};

const delegatedState = {
  pages: undefined as unknown,
  error: undefined as Error | undefined,
  keys: [] as (string | null)[],
  setSize: vi.fn(),
  mutate: vi.fn(),
  config: undefined as Record<string, unknown> | undefined,
  size: 1,
};

vi.mock("swr/infinite", () => ({
  default: (
    getKey: (index: number, previous: unknown) => string | null,
    _fetcher: unknown,
    config: Record<string, unknown>,
  ) => {
    delegatedState.keys = [];
    const pages = delegatedState.pages as { results: unknown[] }[] | undefined;
    for (let index = 0; index < delegatedState.size; index++) {
      delegatedState.keys.push(getKey(index, pages?.[index - 1] ?? null));
    }
    delegatedState.config = config;
    return {
      data: delegatedState.pages,
      error: delegatedState.error,
      isLoading: false,
      isValidating: false,
      size: delegatedState.size,
      setSize: delegatedState.setSize,
      mutate: delegatedState.mutate,
    };
  },
}));

vi.mock("swr", () => ({
  useSWRConfig: () => ({ cache: new Map(), mutate: vi.fn() }),
  default: (
    key: string | null,
    fetcher: (url: string) => Promise<unknown>,
    config: Record<string, unknown>,
  ) => {
    if (!key) {
      return {
        data: undefined,
        error: undefined,
        isLoading: false,
        mutate: vi.fn(),
      };
    }
    if (key.includes("/agents?archived=true")) {
      return {
        data: { results: state.archivedAgents },
        error: undefined,
        isLoading: false,
        mutate: vi.fn(),
      };
    }
    if (key.includes("/agents")) {
      return {
        data: { results: state.agents },
        error: undefined,
        isLoading: false,
        mutate: vi.fn(),
      };
    }
    if (key.includes("parentAgentSessionId=")) {
      return {
        data: { results: [], totalCount: 0 },
        error: undefined,
        isLoading: false,
        mutate: vi.fn(),
      };
    }
    state.config = config;
    state.key = key;
    state.fetcher = fetcher;
    return {
      data: state.data,
      error: state.error,
      isLoading: state.isLoading,
      mutate: state.mutate,
    };
  },
}));

let rerender: (() => void) | undefined;

async function poll() {
  await waitFor(() => expect(state.fetcher).toBeDefined());
  state.data = await state.fetcher!(state.key!);
  rerender?.();
}

vi.mock("@/lib/utils", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/utils")>("@/lib/utils");
  return {
    ...actual,
    fetcher: (url: string) => {
      state.urls.push(url);
      return Promise.resolve(state.responses.shift());
    },
  };
});

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "https://backend.example",
  useAuth: () => ({ user: { id: "user-1" }, ownsWorkspace: true }),
}));
vi.mock("@/components/back-button", () => ({
  BackButton: () => null,
}));

import TriggerRunDetailPage, { RUN_DETAIL_ERROR_NOTICE } from "./trigger-run";
import { RUN_DETAIL_POLL_MS } from "@/hooks/use-trigger-run-detail";
import { RUN_TIMELINE_EMPTY_NOTICE } from "@/components/run-timeline";
import { firePageShow, openDropdownMenu } from "@/test/test-utils";

const T0 = 1_767_258_000_000;

function run(over: Partial<TriggerRunDetail> = {}): TriggerRunDetail {
  return {
    id: "run-1",
    triggerId: "trigger-1",
    triggerName: "Nightly digest",
    status: "success",
    eventType: null,
    eventData: null,
    startedAt: new Date(T0),
    completedAt: new Date(T0 + 5_000),
    errorMessage: null,
    stats: null,
    unloadedToolSets: [],
    failedToolCalls: 0,
    createdAt: new Date(T0),
    finalText: "Three cards moved to Done.",
    eventsTruncated: false,
    ...over,
  };
}

function event(over: Partial<RunEvent> & { id: string }): RunEvent {
  return {
    runId: "run-1",
    parentEventId: null,
    seq: 0,
    type: "tool-call",
    toolName: "search",
    startedAt: T0,
    durationMs: 100,
    status: "completed",
    error: null,
    modelSwitch: null,
    childrenTruncated: false,
    ...over,
  };
}

function task(
  id: string,
  over: Partial<{
    labelText: string;
    status: string;
    agentId: string;
    createdAt: string;
    delegatedBy: {
      agentSessionId: string;
      agentId: string;
      agentName: string;
      triggerRunId: string | null;
    };
  }> = {},
) {
  return {
    id,
    labelText: over.labelText ?? `Task ${id}`,
    status: over.status ?? "succeeded",
    agentId: over.agentId ?? "worker",
    delegatedBy: over.delegatedBy ?? {
      agentSessionId: "run-1",
      agentId: "parent",
      agentName: "Parent",
      triggerRunId: "run-1",
    },
    createdAt: over.createdAt ?? "2026-01-01T00:00:00Z",
    updatedAt: over.createdAt ?? "2026-01-01T00:00:00Z",
    lastActiveAt: over.createdAt ?? "2026-01-01T00:00:00Z",
  };
}

const params = Promise.resolve({
  orgId: "org-1",
  workspaceId: "ws-1",
  runId: "run-1",
});

let view!: ReturnType<typeof render>;

// why: use() suspends on the params Promise, so the render must settle in an async act
function mountPageView() {
  view = render(
    <Suspense fallback={null}>
      <TriggerRunDetailPage params={params} />
    </Suspense>,
  );
}

async function renderPage() {
  await act(async () => {
    mountPageView();
  });
  await screen.findByRole("heading", { name: "Trigger run" });
  rerender = () => {
    view.rerender(
      <Suspense fallback={null}>
        <TriggerRunDetailPage params={params} />
      </Suspense>,
    );
  };
}

describe("TriggerRunDetailPage", () => {
  beforeEach(() => {
    state.responses = [];
    state.urls = [];
    state.config = undefined;
    state.data = undefined;
    state.error = undefined;
    state.isLoading = false;
    state.mutate.mockReset();
    state.key = null;
    state.fetcher = undefined;
    delegatedState.pages = undefined;
    delegatedState.error = undefined;
    delegatedState.keys = [];
    delegatedState.setSize.mockReset();
    delegatedState.mutate.mockReset();
    delegatedState.config = undefined;
    delegatedState.size = 1;
    state.agents = [];
    state.archivedAgents = [];
    rerender = undefined;
  });

  it("renders the run, its timeline and its final text", async () => {
    state.responses = [
      {
        run: run(),
        events: [
          event({ id: "a", toolName: "search" }),
          event({ id: "b", seq: 1, type: "text", startedAt: T0 + 200 }),
        ],
      },
    ];

    await renderPage();
    await poll();

    expect(screen.getByText("Nightly digest")).toBeInTheDocument();
    expect(screen.getByText("search")).toBeInTheDocument();
    expect(screen.getByText("Generating response...")).toBeInTheDocument();
    expect(screen.getByText("Three cards moved to Done.")).toBeInTheDocument();
    expect(state.urls[0]).toBe(
      "https://backend.example/organizations/org-1/workspaces/ws-1/trigger-runs/run-1",
    );
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("lists delegated tasks oldest first with their target Agent, including archived Agents, between Response and Timeline", async () => {
    state.data = { run: run(), events: [] };
    delegatedState.pages = [
      {
        results: [
          task("task-2", {
            labelText: "Second task",
            agentId: "archived-worker",
            createdAt: "2026-01-01T00:00:02Z",
          }),
          task("task-1", {
            labelText: "First task",
            status: "failed",
            agentId: "active-worker",
            createdAt: "2026-01-01T00:00:01Z",
          }),
        ],
        totalCount: 2,
      },
    ];
    state.agents = [{ id: "active-worker", name: "Worker" }];
    state.archivedAgents = [
      { id: "archived-worker", name: "Old Worker", reason: "archived" },
    ];

    await renderPage();

    const list = screen.getByRole("list", { name: "Delegated tasks" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByRole("link")).toHaveTextContent("First task");
    expect(within(items[0]).getByText("to Worker")).toBeInTheDocument();
    expect(within(items[0]).getByText("Failed")).toBeInTheDocument();
    expect(within(items[1]).getByRole("link")).toHaveTextContent("Second task");
    expect(within(items[1]).getByText("to Old Worker")).toBeInTheDocument();
    expect(within(items[0]).getByRole("link")).toHaveAttribute(
      "href",
      "/org-1/workspace/ws-1/sessions/task-1",
    );
    expect(delegatedState.keys[0]).toBe(
      "https://backend.example/organizations/org-1/workspaces/ws-1/sessions?parentAgentSessionId=run-1&limit=100&offset=0",
    );

    const response = screen.getByRole("heading", { name: "Response" });
    const delegated = screen.getByRole("heading", { name: "Delegated tasks" });
    const timeline = screen.getByRole("heading", { name: "Timeline" });
    expect(response.compareDocumentPosition(delegated)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(delegated.compareDocumentPosition(timeline)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("shows the delegated tasks read failure with a retry", async () => {
    state.data = { run: run(), events: [] };
    delegatedState.error = new Error("500");

    await renderPage();

    expect(
      screen.getByText(/Failed to load delegated tasks/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(delegatedState.mutate).toHaveBeenCalled();
  });

  it("leaves out the Delegated tasks section when the run has none", async () => {
    state.data = { run: run(), events: [] };

    await renderPage();

    expect(
      screen.queryByRole("heading", { name: "Delegated tasks" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("list", { name: "Delegated tasks" }),
    ).not.toBeInTheDocument();
  });

  it("shows a running task's spinner and a stopped task on the run page", async () => {
    state.data = { run: run(), events: [] };
    delegatedState.pages = [
      {
        results: [
          task("task-2", {
            labelText: "Running task",
            status: "running",
            createdAt: "2026-01-01T00:00:02Z",
          }),
          task("task-1", {
            labelText: "Stopped task",
            status: "cancelled",
            createdAt: "2026-01-01T00:00:01Z",
          }),
        ],
        totalCount: 2,
      },
    ];
    state.agents = [{ id: "worker", name: "Worker" }];

    await renderPage();

    const list = await screen.findByRole("list", { name: "Delegated tasks" });
    const items = within(list).getAllByRole("listitem");
    expect(within(items[0]).getByText("Stopped")).toBeInTheDocument();
    expect(
      within(items[1]).getByRole("img", { name: "Replying" }),
    ).toBeInTheDocument();
    expect(within(items[1]).getByText("to Worker")).toBeInTheDocument();
  });

  it("fetches further pages and shows every delegated task oldest first", async () => {
    state.data = { run: run(), events: [] };
    const at = (index: number) =>
      new Date(Date.UTC(2026, 0, 1) + index * 1_000).toISOString();
    const all = Array.from({ length: 102 }, (_, index) =>
      task(`task-${index}`, {
        labelText: `Task ${index}`,
        createdAt: at(index),
      }),
    );
    const firstPage = {
      results: [...all].reverse().slice(0, 100),
      totalCount: 102,
    };
    const secondPage = { results: [all[1], all[0]], totalCount: 102 };
    delegatedState.pages = [firstPage];
    delegatedState.setSize.mockImplementation((argument: unknown) => {
      delegatedState.size =
        typeof argument === "function"
          ? (argument as (current: number) => number)(delegatedState.size)
          : (argument as number);
      return Promise.resolve();
    });

    await renderPage();

    await waitFor(() =>
      expect(delegatedState.setSize).toHaveBeenCalledWith(expect.any(Function)),
    );
    delegatedState.pages = [firstPage, secondPage];
    act(() => rerender?.());

    const list = await screen.findByRole("list", { name: "Delegated tasks" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(102);
    expect(within(items[0]).getByRole("link")).toHaveTextContent("Task 0");
    expect(within(items[1]).getByRole("link")).toHaveTextContent("Task 1");
    expect(within(items[100]).getByRole("link")).toHaveTextContent("Task 100");
    expect(within(items[101]).getByRole("link")).toHaveTextContent("Task 101");
    expect(delegatedState.keys[1]).toBe(
      "https://backend.example/organizations/org-1/workspaces/ws-1/sessions?parentAgentSessionId=run-1&limit=100&offset=100",
    );
  });

  it("refreshes delegated tasks with the run while it runs, and once when it ends", async () => {
    state.data = { run: run({ status: "running" }), events: [] };
    delegatedState.pages = [{ results: [task("task-1")], totalCount: 1 }];

    await renderPage();
    expect(delegatedState.config?.refreshInterval).toBe(RUN_DETAIL_POLL_MS);

    state.data = { run: run({ status: "success" }), events: [] };
    act(() => rerender?.());

    expect(delegatedState.config?.refreshInterval).toBe(0);
    await waitFor(() => expect(delegatedState.mutate).toHaveBeenCalledTimes(1));
  });

  it("renders the row, then the Response, then the Timeline", async () => {
    state.data = { run: run(), events: [] };

    await renderPage();

    const row = screen.getByText("Nightly digest");
    const response = screen.getByRole("heading", { name: "Response" });
    const timeline = screen.getByRole("heading", { name: "Timeline" });
    expect(row.compareDocumentPosition(response)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(response.compareDocumentPosition(timeline)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("offers the Trigger, its other runs and the run id from the header's menu", async () => {
    state.responses = [{ run: run(), events: [] }];

    await renderPage();
    await poll();
    await openDropdownMenu();

    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent?.trim()),
    ).toEqual([
      "Edit trigger",
      "View session",
      "View trigger's runs",
      "Copy run id",
    ]);
    expect(
      screen.getByRole("menuitem", { name: "Edit trigger" }),
    ).toHaveAttribute("href", "/org-1/workspace/ws-1/triggers/trigger-1");
    expect(
      screen.getByRole("menuitem", { name: "View session" }),
    ).toHaveAttribute("href", "/org-1/workspace/ws-1/sessions/run-1");
    expect(
      screen.getByRole("menuitem", { name: "View trigger's runs" }),
    ).toHaveAttribute(
      "href",
      "/org-1/workspace/ws-1/trigger-runs?triggerId=trigger-1",
    );
  });

  it.each(["suppressed", "pending"] as const)(
    "offers no View session for a %s run, which has no Session yet",
    async (status) => {
      state.responses = [{ run: run({ status }), events: [] }];

      await renderPage();
      await poll();
      await openDropdownMenu();

      expect(
        screen.queryByRole("menuitem", { name: "View session" }),
      ).not.toBeInTheDocument();
    },
  );

  it("polls incrementally from below its oldest running event, and folds the patch in", async () => {
    state.responses = [
      {
        run: run({ status: "running", completedAt: null }),
        events: [
          event({ id: "a", toolName: "first" }),
          event({
            id: "b",
            seq: 1,
            toolName: "slow",
            startedAt: T0 + 50,
            durationMs: null,
            status: "running",
          }),
        ],
      },
      {
        run: run(),
        events: [
          event({
            id: "b",
            seq: 1,
            toolName: "slow",
            startedAt: T0 + 50,
            durationMs: 900,
            status: "completed",
          }),
          event({ id: "c", seq: 2, type: "text", startedAt: T0 + 1_000 }),
        ],
      },
    ];

    await renderPage();
    await poll();
    await poll();

    expect(screen.getByText("Generating response...")).toBeInTheDocument();
    expect(state.urls[1]).toMatch(/sinceSeq=0$/);
    expect(screen.getAllByText("slow")).toHaveLength(1);
    expect(screen.getByText("900ms")).toBeInTheDocument();
    expect(screen.getByText("first")).toBeInTheDocument();
  });

  it("refreshes on the flush interval only while the run is running", async () => {
    state.data = { run: run({ status: "running" }), events: [] };
    await renderPage();
    const refresh = state.config?.refreshInterval as (
      latest: unknown,
    ) => number;

    expect(refresh({ run: run({ status: "running" }) })).toBe(
      RUN_DETAIL_POLL_MS,
    );
    expect(refresh({ run: run({ status: "success" }) })).toBe(0);
    expect(refresh({ run: run({ status: "cancelled" }) })).toBe(0);
  });

  it("revalidates when the page is restored from the back/forward cache", async () => {
    state.data = { run: run(), events: [] };
    await renderPage();

    firePageShow(true);

    expect(state.mutate).toHaveBeenCalledOnce();
  });

  it("does not revalidate on an ordinary page load", async () => {
    state.data = { run: run(), events: [] };
    await renderPage();

    firePageShow(false);

    expect(state.mutate).not.toHaveBeenCalled();
  });

  it("renders a run with no events and no final text — one that predates timelines", async () => {
    state.data = { run: run({ finalText: null }), events: [] };

    await renderPage();

    expect(screen.getByText("Nightly digest")).toBeInTheDocument();
    expect(screen.getByText(RUN_TIMELINE_EMPTY_NOTICE)).toBeInTheDocument();
    expect(screen.queryByText("Response")).not.toBeInTheDocument();
  });

  it("warns about the tools a successful run went without (#1184)", async () => {
    state.data = {
      run: run({
        unloadedToolSets: [
          { toolSetId: "mcp-1", name: "Jira", reason: "unreachable" },
        ],
        failedToolCalls: 2,
      }),
      events: [],
    };

    await renderPage();

    expect(screen.getByText("Success")).toBeInTheDocument();
    expect(
      screen.getByText("'Jira' loaded no tools: unreachable"),
    ).toBeInTheDocument();
    expect(screen.getByText("2 tool calls failed")).toBeInTheDocument();
  });

  it("shows the placeholder, never a blank page, before the run has loaded", async () => {
    await renderPage();

    expect(
      screen.getByRole("status", { name: "Loading trigger run" }),
    ).toBeInTheDocument();
  });

  it("says so when the run cannot be read", async () => {
    state.error = new Error("404");

    await renderPage();

    expect(screen.getByText(RUN_DETAIL_ERROR_NOTICE)).toBeInTheDocument();
  });

  it("offers a retry and a way back when the run read fails transiently", async () => {
    state.error = Object.assign(new Error("boom"), { status: 500 });

    await renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(state.mutate).toHaveBeenCalledOnce();
    expect(screen.getByRole("link", { name: "Trigger runs" })).toHaveAttribute(
      "href",
      "/org-1/workspace/ws-1/trigger-runs",
    );
  });

  it.each([404, 403])(
    "offers no retry when the run read answers %i",
    async (status) => {
      state.error = Object.assign(new Error("nope"), { status });

      await renderPage();

      expect(
        screen.queryByRole("button", { name: "Retry" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Trigger runs" }),
      ).toHaveAttribute("href", "/org-1/workspace/ws-1/trigger-runs");
    },
  );
});
