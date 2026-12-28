import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { RunEvent, TriggerRunDetail } from "@platypus/schemas";
import { formatDateTime } from "@/lib/format-date";
import {
  triggerRunDetail as run,
  TRIGGER_RUN_FIXTURE_STARTED_AT,
} from "@/test/trigger-run-fixtures";
import { formatTokens } from "@/lib/context-window";
import {
  RUN_CUT_SHORT_NOTICE,
  RUN_STEP_LIMIT_NOTICE,
} from "@/components/turn-notice";
import { openDropdownMenu } from "@/test/test-utils";
import { RUN_DETAIL_POLL_MS } from "@/hooks/use-trigger-run-detail";
import { TriggerRunStrip } from "./trigger-run-strip";

const copied = vi.hoisted(() => vi.fn<(id: string) => void>());

vi.mock("@/lib/clipboard", () => ({
  copyWithToast: (value: string) => {
    copied(value);
  },
}));

const state = {
  data: undefined as unknown,
  error: undefined as unknown,
  isLoading: false,
  mutate: vi.fn(),
  key: null as string | null,
  fetcher: undefined as ((url: string) => Promise<unknown>) | undefined,
  config: undefined as Record<string, unknown> | undefined,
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

const T0 = TRIGGER_RUN_FIXTURE_STARTED_AT;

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

function strip(props: { runId?: string } = {}) {
  return (
    <TriggerRunStrip
      orgId="org-1"
      workspaceId="ws-1"
      runId={props.runId ?? "run-1"}
    />
  );
}

beforeEach(() => {
  state.data = undefined;
  state.error = undefined;
  state.isLoading = false;
  state.mutate.mockReset();
  state.key = null;
  state.fetcher = undefined;
  state.config = undefined;
  state.responses = [];
  state.urls = [];
  copied.mockReset();
});

describe("TriggerRunStrip", () => {
  it("reads the run detail endpoint for the run", () => {
    state.data = { run: run(), events: [] };

    render(strip());

    expect(state.key).toBe(
      "https://backend.example/organizations/org-1/workspaces/ws-1/trigger-runs/run-1",
    );
  });

  it("shows the Trigger, status and every detail the run row shows", () => {
    state.data = {
      run: run({
        eventType: "card.created",
        stats: {
          steps: 3,
          toolCalls: [{ name: "search", count: 2 }],
          inputTokens: 1_200,
          outputTokens: 345,
          contextOccupancy: 5_000,
        },
      }),
      events: [],
    };

    render(strip());

    expect(
      screen.getByRole("link", { name: "Nightly digest" }),
    ).toHaveAttribute("href", "/org-1/workspace/ws-1/triggers/trigger-1");
    expect(screen.getByText("Success")).toBeInTheDocument();
    expect(screen.getByText(formatDateTime(T0))).toBeInTheDocument();
    expect(screen.getByText(/ago$/)).toBeInTheDocument();
    expect(screen.getByText("Event: card.created")).toBeInTheDocument();
    expect(screen.getByText("Duration: 1m 30s")).toBeInTheDocument();
    expect(screen.getByText("3 steps")).toBeInTheDocument();
    expect(screen.getByText("2 tool calls")).toBeInTheDocument();
    expect(
      screen.getByText(`${formatTokens(1200)} in / ${formatTokens(345)} out`),
    ).toBeInTheDocument();
    expect(screen.getByText("5K context")).toBeInTheDocument();
  });

  it.each([
    ["success", "Success"],
    ["failed", "Failed"],
    ["cancelled", "Cancelled"],
    ["running", "Running"],
    ["pending", "Pending"],
    ["suppressed", "Suppressed"],
  ] as const)("shows the %s status", (status, label) => {
    state.data = {
      run: run({
        status,
        completedAt:
          status === "running" || status === "pending" ? null : new Date(T0),
      }),
      events: [],
    };

    render(strip());

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("shows a failed run's error message", () => {
    state.data = {
      run: run({ status: "failed", errorMessage: "The model call failed" }),
      events: [],
    };

    render(strip());

    expect(screen.getByText("The model call failed")).toBeInTheDocument();
  });

  it("shows run notices, tool warnings and a suppressed notice", () => {
    state.data = {
      run: run({
        stats: {
          steps: 2,
          toolCalls: [],
          inputTokens: 10,
          outputTokens: 5,
          truncatedByTokenLimit: true,
          stoppedAtStepLimit: true,
          fallback: {
            from: { providerId: "p1", model: "old-model" },
            to: { providerId: "p2", model: "new-model" },
          },
        },
        unloadedToolSets: [
          { toolSetId: "mcp-1", name: "Jira", reason: "unreachable" },
          { toolSetId: "gone", name: null, reason: "not_found" },
        ],
        failedToolCalls: 2,
      }),
      events: [],
    };

    render(strip());

    expect(screen.getByText(RUN_CUT_SHORT_NOTICE)).toBeInTheDocument();
    expect(screen.getByText(RUN_STEP_LIMIT_NOTICE)).toBeInTheDocument();
    expect(
      screen.getByText(
        "Fell back from old-model to new-model after the primary Provider failed.",
      ),
    ).toBeInTheDocument();
    const warnings = screen.getByRole("group", { name: "Run warnings" });
    expect(warnings).toHaveTextContent("'Jira' loaded no tools: unreachable");
    expect(warnings).toHaveTextContent("'gone' loaded no tools: not found");
    expect(warnings).toHaveTextContent("2 tool calls failed");
  });

  it("shows the suppressed notice on a suppressed run", () => {
    state.data = {
      run: run({ status: "suppressed", stats: null }),
      events: [],
    };

    render(strip());

    expect(
      screen.getByText(
        "Suppressed: this trigger ran too often for this record, so no Agent was started.",
      ),
    ).toBeInTheDocument();
  });

  it("lets a phone reader expand and collapse the stats", () => {
    state.data = {
      run: run({
        stats: {
          steps: 1,
          toolCalls: [],
          inputTokens: 10,
          outputTokens: 5,
        },
      }),
      events: [],
    };

    render(strip());

    const toggle = screen.getByRole("button", { name: "Show stats" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle.getAttribute("aria-controls")).toBeTruthy();
    expect(screen.getByText("1 step")).toBeInTheDocument();

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveTextContent("Hide stats");
    expect(screen.getByText("1 step")).toBeInTheDocument();
  });

  it("shows every run page action in the menu, with no action that changes the run", async () => {
    state.data = { run: run(), events: [] };

    render(strip());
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
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy run id" }));
    expect(copied).toHaveBeenCalledWith("run-1");
  });

  it("shows the read failure with a retry while leaving the rest of the page alone", () => {
    state.error = Object.assign(new Error("boom"), { status: 500 });

    render(strip());

    expect(screen.getByText(/Failed to load run/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(state.mutate).toHaveBeenCalledOnce();
  });

  it("keeps the last details when a refresh fails after the run loaded", () => {
    state.data = {
      run: run({
        unloadedToolSets: [
          { toolSetId: "mcp-1", name: "Jira", reason: "unreachable" },
        ],
      }),
      events: [],
    };
    state.error = Object.assign(new Error("offline"), { status: 500 });

    render(strip());

    expect(screen.getByText("Success")).toBeInTheDocument();
    expect(
      screen.getByText("'Jira' loaded no tools: unreachable"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Retry" }),
    ).not.toBeInTheDocument();
  });

  it("shows a loading placeholder until the run detail arrives", () => {
    render(strip());

    expect(
      screen.getByRole("status", { name: "Loading trigger run" }),
    ).toBeInTheDocument();
  });

  it("polls every 5 seconds only while the run is live", () => {
    state.data = { run: run({ status: "running" }), events: [] };
    render(strip());
    const refresh = state.config?.refreshInterval as (
      latest: unknown,
    ) => number;

    expect(refresh({ run: run({ status: "running" }), events: [] })).toBe(
      RUN_DETAIL_POLL_MS,
    );
    expect(refresh({ run: run({ status: "pending" }), events: [] })).toBe(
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

  it("reads the run incrementally with sinceSeq while polling", async () => {
    state.data = {
      run: run({ status: "running", completedAt: null }),
      events: [event({ id: "a", seq: 0 })],
    };
    state.responses = [
      {
        run: run({ status: "running", completedAt: null }),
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
        run: run(),
        events: [
          event({ id: "b", seq: 1, durationMs: 900 }),
          event({ id: "c", seq: 2, type: "text", toolName: null }),
        ],
      },
    ];

    render(strip());
    await act(async () => {
      await state.fetcher!(state.key!);
      await state.fetcher!(state.key!);
    });

    expect(state.urls[0]).toBe(
      "https://backend.example/organizations/org-1/workspaces/ws-1/trigger-runs/run-1",
    );
    expect(state.urls[1]).toBe(
      "https://backend.example/organizations/org-1/workspaces/ws-1/trigger-runs/run-1?sinceSeq=0",
    );
  });

  it("shows the updated run when its data changes", () => {
    state.data = {
      run: run({ status: "running", completedAt: null }),
      events: [],
    };
    const view = render(strip());
    expect(screen.getByText("Running")).toBeInTheDocument();

    state.data = {
      run: run({ status: "failed", errorMessage: "The model call failed" }),
      events: [],
    };
    view.rerender(strip());

    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByText("The model call failed")).toBeInTheDocument();
  });

  it("does not read the next run incrementally from the previous run's events", async () => {
    state.data = {
      run: run({ status: "running", completedAt: null }),
      events: [],
    };
    state.responses = [
      {
        run: run({ status: "running", completedAt: null }),
        events: [
          event({ id: "a", seq: 0 }),
          event({ id: "b", seq: 1, durationMs: null, status: "running" }),
        ],
      },
      { run: run({ id: "run-2" }), events: [] },
    ];
    const view = render(strip());
    await act(async () => {
      await state.fetcher!(state.key!);
    });

    state.data = { run: run({ id: "run-2" }), events: [] };
    view.rerender(strip({ runId: "run-2" }));
    await act(async () => {
      await state.fetcher!(state.key!);
    });

    expect(state.urls[1]).toBe(
      "https://backend.example/organizations/org-1/workspaces/ws-1/trigger-runs/run-2",
    );
  });

  it("refreshes the run once more when it ends", async () => {
    state.data = {
      run: run({ status: "running", completedAt: null }),
      events: [],
    };
    const view = render(strip());
    expect(state.mutate).not.toHaveBeenCalled();

    state.data = { run: run({ status: "success" }), events: [] };
    view.rerender(strip());

    await waitFor(() => expect(state.mutate).toHaveBeenCalledOnce());
  });

  it("does not refresh on mount when the run already ended", () => {
    state.data = { run: run(), events: [] };

    render(strip());

    expect(state.mutate).not.toHaveBeenCalled();
  });
});
