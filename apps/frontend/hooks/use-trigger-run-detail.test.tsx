import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { RunEvent, TriggerRunDetail } from "@platypus/schemas";
import { triggerRunDetail } from "@/test/trigger-run-fixtures";
import { firePageShow } from "@/test/test-utils";

const state = {
  data: undefined as unknown,
  error: undefined as unknown,
  isLoading: false,
  mutate: vi.fn(),
  keys: [] as (string | null)[],
  key: null as string | null,
  config: undefined as Record<string, unknown> | undefined,
  fetcher: undefined as ((url: string) => Promise<unknown>) | undefined,
  responses: [] as { run: TriggerRunDetail; events: RunEvent[] }[],
  urls: [] as string[],
};

vi.mock("swr", () => ({
  useSWRConfig: () => ({ cache: new Map() }),
  default: (
    key: string | null,
    fetcher: (url: string) => Promise<unknown>,
    config: Record<string, unknown>,
  ) => {
    state.keys.push(key);
    if (!key) {
      return {
        data: undefined,
        error: undefined,
        isLoading: false,
        mutate: vi.fn(),
      };
    }
    state.key = key;
    state.fetcher = fetcher;
    state.config = config;
    return {
      data: state.data,
      error: state.error,
      isLoading: state.isLoading,
      mutate: state.mutate,
    };
  },
}));

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "https://backend.example",
  useAuth: () => ({ user: { id: "user-1" }, isPending: false }),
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

import { useTriggerRunDetail } from "./use-trigger-run-detail";

const T0 = 1_767_258_000_000;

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

function Probe({ runId = "run-1" }: { runId?: string | null }) {
  const { data } = useTriggerRunDetail(
    { orgId: "org-1", workspaceId: "ws-1" },
    runId,
  );
  return (
    <div>
      {data
        ? `${data.run.status}:${data.events.map((e) => e.id).join(",")}`
        : "loading"}
    </div>
  );
}

beforeEach(() => {
  state.data = undefined;
  state.error = undefined;
  state.isLoading = false;
  state.mutate.mockReset();
  state.keys = [];
  state.key = null;
  state.config = undefined;
  state.fetcher = undefined;
  state.responses = [];
  state.urls = [];
});

describe("useTriggerRunDetail", () => {
  it("reads the run detail endpoint for the run", () => {
    state.data = { run: triggerRunDetail({ id: "run-1" }), events: [] };

    render(<Probe />);

    expect(state.key).toBe(
      "https://backend.example/organizations/org-1/workspaces/ws-1/trigger-runs/run-1",
    );
  });

  it("requests nothing without a run id", () => {
    render(<Probe runId={null} />);

    expect(state.keys.some((key) => key?.includes("/trigger-runs/"))).toBe(
      false,
    );
    expect(state.key).toBeNull();
  });

  it("polls every 5 seconds only while the run is live", () => {
    state.data = { run: triggerRunDetail({ status: "running" }), events: [] };
    render(<Probe />);
    const refresh = state.config?.refreshInterval as (
      latest: unknown,
    ) => number;

    expect(
      refresh({
        run: triggerRunDetail({ status: "running" }),
        events: [],
      }),
    ).toBe(5_000);
    expect(
      refresh({
        run: triggerRunDetail({ status: "pending" }),
        events: [],
      }),
    ).toBe(5_000);
    for (const status of [
      "success",
      "failed",
      "cancelled",
      "suppressed",
    ] as const) {
      expect(refresh({ run: triggerRunDetail({ status }), events: [] })).toBe(
        0,
      );
    }
    expect(state.config?.refreshWhenHidden).toBe(false);
    expect(state.config?.revalidateOnFocus).toBe(false);
  });

  it("reads incrementally with sinceSeq while polling and folds the patch in", async () => {
    state.data = {
      run: triggerRunDetail({ status: "running", completedAt: null }),
      events: [event({ id: "a", seq: 0 })],
    };
    state.responses = [
      {
        run: triggerRunDetail({ status: "running", completedAt: null }),
        events: [
          event({ id: "a", seq: 0 }),
          event({
            id: "b",
            seq: 1,
            durationMs: null,
            status: "running",
          }),
        ],
      },
      {
        run: triggerRunDetail({ status: "success" }),
        events: [
          event({
            id: "b",
            seq: 1,
            durationMs: 900,
            status: "completed",
          }),
          event({ id: "c", seq: 2, type: "text", toolName: null }),
        ],
      },
    ];

    render(<Probe />);
    let second: unknown;
    await act(async () => {
      await state.fetcher!(state.key!);
      second = await state.fetcher!(state.key!);
    });

    expect(state.urls[0]).toBe(
      "https://backend.example/organizations/org-1/workspaces/ws-1/trigger-runs/run-1",
    );
    expect(state.urls[1]).toBe(
      "https://backend.example/organizations/org-1/workspaces/ws-1/trigger-runs/run-1?sinceSeq=0",
    );
    expect(
      (second as { events: { id: string; durationMs: number | null }[] })
        .events,
    ).toEqual([
      expect.objectContaining({ id: "a", durationMs: 100 }),
      expect.objectContaining({ id: "b", durationMs: 900 }),
      expect.objectContaining({ id: "c", durationMs: 100 }),
    ]);
  });

  it("does not read the next run incrementally from the previous run's events", async () => {
    state.data = {
      run: triggerRunDetail({ status: "running", completedAt: null }),
      events: [],
    };
    state.responses = [
      {
        run: triggerRunDetail({ status: "running", completedAt: null }),
        events: [
          event({ id: "a", seq: 0 }),
          event({ id: "b", seq: 1, durationMs: null, status: "running" }),
        ],
      },
      { run: triggerRunDetail({ id: "run-2" }), events: [] },
    ];
    const view = render(<Probe />);
    await act(async () => {
      await state.fetcher!(state.key!);
    });

    state.data = { run: triggerRunDetail({ id: "run-2" }), events: [] };
    view.rerender(<Probe runId="run-2" />);
    await act(async () => {
      await state.fetcher!(state.key!);
    });

    expect(state.urls[1]).toBe(
      "https://backend.example/organizations/org-1/workspaces/ws-1/trigger-runs/run-2",
    );
  });

  it("refreshes once more when a live run ends", async () => {
    state.data = {
      run: triggerRunDetail({ status: "running", completedAt: null }),
      events: [],
    };
    const view = render(<Probe />);
    expect(state.mutate).not.toHaveBeenCalled();

    state.data = { run: triggerRunDetail({ status: "success" }), events: [] };
    view.rerender(<Probe />);

    await waitFor(() => expect(state.mutate).toHaveBeenCalledOnce());
  });

  it("does not refresh on mount when the run already ended", () => {
    state.data = { run: triggerRunDetail(), events: [] };

    render(<Probe />);

    expect(state.mutate).not.toHaveBeenCalled();
  });

  it("revalidates when the page is restored from the back/forward cache", () => {
    state.data = { run: triggerRunDetail(), events: [] };
    render(<Probe />);

    firePageShow(true);

    expect(state.mutate).toHaveBeenCalledOnce();
  });

  it("does not revalidate on an ordinary page load", () => {
    state.data = { run: triggerRunDetail(), events: [] };
    render(<Probe />);

    firePageShow(false);

    expect(state.mutate).not.toHaveBeenCalled();
  });

  it("shows the run's data as it changes", () => {
    state.data = {
      run: triggerRunDetail({ status: "running", completedAt: null }),
      events: [],
    };
    const view = render(<Probe />);
    expect(screen.getByText("running:")).toBeInTheDocument();

    state.data = {
      run: triggerRunDetail({ status: "success" }),
      events: [event({ id: "a" })],
    };
    view.rerender(<Probe />);

    expect(screen.getByText("success:a")).toBeInTheDocument();
  });
});
