import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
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
};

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
        data: { results: [] },
        error: undefined,
        isLoading: false,
        mutate: vi.fn(),
      };
    }
    if (key.includes("/agents")) {
      return {
        data: { results: [] },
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

const { replaceSpy } = vi.hoisted(() => ({
  replaceSpy: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceSpy, push: vi.fn() }),
}));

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
  useAuth: () => ({
    user: { id: "user-1" },
    ownsWorkspace: true,
    isPending: false,
  }),
}));
vi.mock("@/components/back-button", () => ({
  BackButton: () => null,
}));

import TriggerRunDetailPage, { RUN_DETAIL_ERROR_NOTICE } from "./trigger-run";
import { RUN_DETAIL_POLL_MS } from "@/hooks/use-trigger-run-detail";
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
    hasSession: false,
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
}

function rerenderPage() {
  view.rerender(
    <Suspense fallback={null}>
      <TriggerRunDetailPage params={params} />
    </Suspense>,
  );
}

async function poll() {
  await waitFor(() => expect(state.fetcher).toBeDefined());
  state.data = await state.fetcher!(state.key!);
  rerenderPage();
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
    replaceSpy.mockReset();
  });

  it("redirects a run that has a Session to its Session, replacing the history entry", async () => {
    state.data = {
      run: run({ hasSession: true }),
      events: [event({ id: "a" })],
    };

    await renderPage();

    await waitFor(() =>
      expect(replaceSpy).toHaveBeenCalledWith(
        "/org-1/workspace/ws-1/sessions/run-1",
      ),
    );
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Nightly digest")).not.toBeInTheDocument();
  });

  it("shows only the run row with its status and error when the run has no Session", async () => {
    state.data = {
      run: run({
        status: "failed",
        errorMessage: "The model call failed",
        finalText: "Never shown here.",
      }),
      events: [event({ id: "a" })],
    };

    await renderPage();

    expect(screen.getByText("Nightly digest")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByText("The model call failed")).toBeInTheDocument();
    expect(screen.queryByText("Never shown here.")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Response" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Delegated tasks" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Timeline" }),
    ).not.toBeInTheDocument();
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["pending", run({ status: "pending", completedAt: null })],
    ["suppressed", run({ status: "suppressed", stats: null })],
    [
      "failed before starting",
      run({ status: "failed", errorMessage: "Could not start" }),
    ],
  ])(
    "shows the reduced page without redirecting for a %s run with no Session",
    async (_label, over) => {
      state.data = { run: over, events: [] };

      await renderPage();
      rerenderPage();

      expect(screen.getByText("Nightly digest")).toBeInTheDocument();
      expect(replaceSpy).not.toHaveBeenCalled();
      expect(
        screen.queryByRole("heading", { name: "Response" }),
      ).not.toBeInTheDocument();
    },
  );

  it("moves a pending run's page to its Session once the Session exists", async () => {
    state.data = {
      run: run({ status: "pending", completedAt: null, hasSession: false }),
      events: [],
    };

    await renderPage();
    const refresh = state.config?.refreshInterval as (
      latest: unknown,
    ) => number;
    expect(
      refresh({
        run: run({ status: "pending", completedAt: null }),
        events: [],
      }),
    ).toBe(RUN_DETAIL_POLL_MS);
    expect(replaceSpy).not.toHaveBeenCalled();

    state.data = {
      run: run({ status: "running", completedAt: null, hasSession: true }),
      events: [],
    };
    rerenderPage();

    await waitFor(() =>
      expect(replaceSpy).toHaveBeenCalledWith(
        "/org-1/workspace/ws-1/sessions/run-1",
      ),
    );
  });

  it("stops polling a finished run", async () => {
    state.data = { run: run(), events: [] };
    await renderPage();
    const refresh = state.config?.refreshInterval as (
      latest: unknown,
    ) => number;

    expect(refresh({ run: run({ status: "running" }), events: [] })).toBe(
      RUN_DETAIL_POLL_MS,
    );
    for (const status of [
      "success",
      "failed",
      "cancelled",
      "suppressed",
    ] as const) {
      expect(refresh({ run: run({ status }), events: [] })).toBe(0);
    }
    expect(state.config?.refreshWhenHidden).toBe(false);
    expect(state.config?.revalidateOnFocus).toBe(false);
  });

  it("reads the run detail endpoint and keeps its final text out of the reduced page", async () => {
    state.responses = [
      {
        run: run({ finalText: "Not rendered here." }),
        events: [],
      },
    ];

    await renderPage();
    await poll();

    expect(state.urls[0]).toBe(
      "https://backend.example/organizations/org-1/workspaces/ws-1/trigger-runs/run-1",
    );
    expect(screen.queryByText("Not rendered here.")).not.toBeInTheDocument();
  });

  it("offers the Trigger, its other runs and the run id from the header's menu, without View session", async () => {
    state.data = { run: run(), events: [] };

    await renderPage();
    await openDropdownMenu();

    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent?.trim()),
    ).toEqual(["Edit trigger", "View trigger's runs", "Copy run id"]);
    expect(
      screen.getByRole("menuitem", { name: "Edit trigger" }),
    ).toHaveAttribute("href", "/org-1/workspace/ws-1/triggers/trigger-1");
    expect(
      screen.getByRole("menuitem", { name: "View trigger's runs" }),
    ).toHaveAttribute(
      "href",
      "/org-1/workspace/ws-1/trigger-runs?triggerId=trigger-1",
    );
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
