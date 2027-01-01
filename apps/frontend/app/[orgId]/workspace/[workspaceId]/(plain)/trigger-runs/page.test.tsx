import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Suspense } from "react";
import type { TriggerRunStats, TriggerRunWithTrigger } from "@platypus/schemas";

const state = {
  pages: [] as { results: TriggerRunWithTrigger[] }[],
  keys: [] as (string | null)[],
  config: undefined as Record<string, unknown> | undefined,
  size: 1,
  setSize: vi.fn(),
  mutate: vi.fn(),
  isLoading: false,
  resolved: true,
  error: undefined as Error | undefined,
  triggers: [] as { id: string; name: string }[],
  triggersError: undefined as Error | undefined,
  triggersMutate: vi.fn(),
};

vi.mock("swr/infinite", () => ({
  default: (
    getKey: (
      index: number,
      previous: { results: TriggerRunWithTrigger[] } | null,
    ) => string | null,
    _fetcher: unknown,
    config: Record<string, unknown>,
  ) => {
    state.config = config;
    state.keys = [];
    for (let i = 0; i < Math.max(state.size, 1); i++) {
      state.keys.push(getKey(i, state.pages[i - 1] ?? null));
    }
    return {
      data: state.resolved ? state.pages : undefined,
      size: state.size,
      setSize: state.setSize,
      mutate: state.mutate,
      isLoading: state.isLoading,
      error: state.error,
      isValidating: false,
    };
  },
}));

const TRIGGERS = [
  { id: "trigger-1", name: "Nightly digest" },
  { id: "trigger-2", name: "Card watcher" },
];

vi.mock("swr", () => ({
  useSWRConfig: () => ({ cache: new Map() }),
  default: () => ({
    data: state.triggersError ? undefined : { results: state.triggers },
    error: state.triggersError,
    isLoading: false,
    mutate: state.triggersMutate,
  }),
}));

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "https://backend.example",
  useAuth: () => ({ user: { id: "user-1" } }),
}));
vi.mock("@/components/back-button", () => ({
  BackButton: () => null,
}));

const { replaceSpy } = vi.hoisted(() => ({
  replaceSpy: vi.fn(),
}));
vi.mock("next/navigation", async (importOriginal) => {
  const { navigationMock } = await import("@/test/test-utils");
  return {
    ...(await importOriginal<typeof import("next/navigation")>()),
    ...navigationMock,
    useRouter: () => ({ replace: replaceSpy, push: vi.fn() }),
  };
});

const { toastSuccessSpy, toastErrorSpy } = vi.hoisted(() => ({
  toastSuccessSpy: vi.fn(),
  toastErrorSpy: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { success: toastSuccessSpy, error: toastErrorSpy },
}));

import TriggerRunsPage from "./page";
import {
  RUN_CUT_SHORT_NOTICE,
  RUN_STEP_LIMIT_NOTICE,
} from "@/components/turn-notice";
import { RUN_SUPPRESSED_NOTICE } from "@/components/trigger-run-parts";
import {
  firePageShow,
  openDropdownMenu,
  selectOption,
} from "@/test/test-utils";

function stats(overrides?: Partial<TriggerRunStats>): TriggerRunStats {
  return {
    steps: 1,
    toolCalls: [],
    inputTokens: 100,
    outputTokens: 4096,
    ...overrides,
  };
}

function run(
  overrides: Partial<TriggerRunWithTrigger> = {},
): TriggerRunWithTrigger {
  return {
    id: "run-1",
    triggerId: "trigger-1",
    triggerName: "Nightly digest",
    status: "success",
    startedAt: new Date("2026-01-01T09:00:00Z"),
    completedAt: new Date("2026-01-01T09:00:10Z"),
    stats: stats(),
    unloadedToolSets: [],
    failedToolCalls: 0,
    createdAt: new Date("2026-01-01T09:00:00Z"),
    ...overrides,
  };
}

async function renderPage() {
  // why: use() suspends on the params Promise, so the render must settle in an async act
  function mountPage() {
    render(
      <Suspense>
        <TriggerRunsPage
          params={Promise.resolve({ orgId: "org-1", workspaceId: "ws-1" })}
        />
      </Suspense>,
    );
  }
  await act(async () => {
    mountPage();
  });
  await screen.findByRole("heading", { name: "Trigger runs" });
}

async function renderRuns(rows: TriggerRunWithTrigger[]) {
  state.pages = [{ results: rows }];
  await renderPage();
}

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  state.pages = [];
  state.size = 1;
  state.isLoading = false;
  state.resolved = true;
  state.error = undefined;
  state.triggers = TRIGGERS;
  state.triggersError = undefined;
  state.triggersMutate.mockReset();
});

describe("Trigger runs list", () => {
  it("lists runs from every trigger, each row naming its Trigger and opening its run", async () => {
    await renderRuns([
      run(),
      run({
        id: "run-2",
        triggerId: "trigger-2",
        triggerName: "Card watcher",
      }),
    ]);

    expect(
      screen.getByRole("link", { name: /Nightly digest/ }),
    ).toHaveAttribute("href", "/org-1/workspace/ws-1/trigger-runs/run-1");
    expect(screen.getByRole("link", { name: /Card watcher/ })).toHaveAttribute(
      "href",
      "/org-1/workspace/ws-1/trigger-runs/run-2",
    );
  });

  it("edits a row's Trigger from its menu", async () => {
    await renderRuns([run()]);
    await openDropdownMenu();

    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent?.trim()),
    ).toEqual(["Edit trigger", "Copy run id"]);
    expect(
      screen.getByRole("menuitem", { name: "Edit trigger" }),
    ).toHaveAttribute("href", "/org-1/workspace/ws-1/triggers/trigger-1");
  });

  it("keeps the heading static whatever the filters say", async () => {
    window.history.replaceState(null, "", "?triggerId=trigger-1");
    await renderRuns([run()]);

    expect(
      screen.getByRole("heading", { name: "Trigger runs" }),
    ).toBeInTheDocument();
  });

  it("asks the workspace-wide endpoint, unfiltered, for the first page", async () => {
    await renderRuns([run()]);

    expect(state.keys[0]).toContain(
      "https://backend.example/organizations/org-1/workspaces/ws-1/trigger-runs?",
    );
    expect(state.keys[0]).toContain("limit=50");
    expect(state.keys[0]).toContain("offset=0");
    expect(state.keys[0]).not.toContain("triggerId=");
    expect(state.keys[0]).not.toContain("status=");
  });
});

describe("Trigger runs filters", () => {
  it("carries the URL's trigger and status into the request", async () => {
    window.history.replaceState(null, "", "?triggerId=trigger-2&status=failed");
    await renderRuns([run()]);

    expect(state.keys[0]).toContain("triggerId=trigger-2");
    expect(state.keys[0]).toContain("status=failed");
  });

  it("shows the URL's trigger as the selected filter", async () => {
    window.history.replaceState(null, "", "?triggerId=trigger-2");
    await renderRuns([run()]);

    expect(
      screen.getAllByRole("combobox").map((el) => el.textContent),
    ).toContain("Card watcher");
  });

  it("names the filtered trigger before the dropdown's triggers arrive", async () => {
    state.triggers = [];
    window.history.replaceState(null, "", "?triggerId=trigger-1");
    await renderRuns([run()]);

    expect(
      screen.getAllByRole("combobox").map((el) => el.textContent),
    ).toContain("Nightly digest");
  });

  it("writes the chosen trigger to the URL without a server round-trip", async () => {
    await renderRuns([run()]);

    await act(async () => {
      await selectOption("All triggers", "Card watcher");
    });

    expect(window.location.search).toBe("?triggerId=trigger-2");
    expect(state.keys[0]).toContain("triggerId=trigger-2");
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it("writes the chosen status to the URL without a server round-trip", async () => {
    await renderRuns([run()]);

    await act(async () => {
      await selectOption("All statuses", "Failed");
    });

    expect(window.location.search).toBe("?status=failed");
    expect(state.keys[0]).toContain("status=failed");
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it("shows the triggers read failure above the filters with a retry", async () => {
    state.triggersError = new Error("500");
    await renderRuns([run()]);

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Failed to load triggers/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(state.triggersMutate).toHaveBeenCalled();
  });

  it("labels a filtered trigger it cannot look up without showing its raw id", async () => {
    state.triggersError = new Error("500");
    window.history.replaceState(null, "", "?triggerId=trigger-missing");
    await renderRuns([]);

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getAllByRole("combobox").map((el) => el.textContent),
    ).toContain("Selected trigger");
  });

  it("drops the parameter again when the filter goes back to all", async () => {
    window.history.replaceState(null, "", "?status=failed");
    await renderRuns([run()]);

    await act(async () => {
      await selectOption("Failed", "All statuses");
    });

    expect(window.location.search).toBe("");
    expect(replaceSpy).not.toHaveBeenCalled();
  });
});

describe("Trigger runs empty states", () => {
  it("shows the placeholder, not an empty state, before the runs have loaded", async () => {
    state.resolved = false;
    await renderPage();

    expect(
      screen.getByRole("status", { name: "Loading trigger runs" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/No runs yet/)).not.toBeInTheDocument();
  });

  it("says the workspace has no runs when nothing is filtered", async () => {
    await renderRuns([]);

    expect(screen.getByText(/No runs yet/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Clear filters" }),
    ).not.toBeInTheDocument();
  });

  it("says nothing matches, and offers a way out, when a filter is active", async () => {
    window.history.replaceState(null, "", "?status=failed");
    await renderRuns([]);

    expect(screen.getByText(/No runs match/)).toBeInTheDocument();
    expect(screen.queryByText(/No runs yet/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Clear filters" }),
    ).toBeInTheDocument();
  });

  it("reports a failed read rather than showing an empty list", async () => {
    window.history.replaceState(null, "", "?status=bogus");
    state.error = new Error("Bad Request");
    await renderRuns([]);

    expect(screen.getByText(/Couldn't load runs/)).toBeInTheDocument();
    expect(screen.queryByText(/No runs match/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No runs yet/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Clear filters" }),
    ).toBeInTheDocument();
  });

  it("offers a retry beside the filters when the read fails", async () => {
    window.history.replaceState(null, "", "?status=bogus");
    state.error = new Error("Bad Request");
    await renderRuns([]);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(state.mutate).toHaveBeenCalledOnce();
  });

  it("offers a retry even when no filter is active", async () => {
    state.error = new Error("Server error");
    await renderRuns([]);

    expect(screen.getByText(/Couldn't load runs/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Clear filters" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("keeps showing the runs it has when a later refresh fails", async () => {
    state.error = new Error("Bad Request");
    await renderRuns([run()]);

    expect(screen.getByText("Nightly digest")).toBeInTheDocument();
  });

  it("clears every filter from the URL", async () => {
    window.history.replaceState(null, "", "?status=failed&triggerId=trigger-1");
    await renderRuns([]);

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(window.location.search).toBe("");
    expect(replaceSpy).not.toHaveBeenCalled();
  });
});

describe("Trigger runs paging", () => {
  const fullPage = Array.from({ length: 50 }, (_, i) =>
    run({ id: `run-${i}` }),
  );

  it("offers Load more while a full page came back", async () => {
    await renderRuns(fullPage);

    expect(
      screen.getByRole("button", { name: "Load more" }),
    ).toBeInTheDocument();
  });

  it("hides Load more once every run is shown", async () => {
    await renderRuns(fullPage.slice(0, 12));

    expect(
      screen.queryByRole("button", { name: "Load more" }),
    ).not.toBeInTheDocument();
  });

  it("asks for the next page and keeps the loaded ones", async () => {
    await renderRuns(fullPage);

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    expect(state.setSize).toHaveBeenCalled();
    const nextSize = state.setSize.mock.calls[0][0] as
      number | ((s: number) => number);
    expect(typeof nextSize === "function" ? nextSize(1) : nextSize).toBe(2);
  });

  it("polls every ten seconds, refreshing every loaded page, but not while hidden", async () => {
    await renderRuns([run()]);

    expect(state.config).toMatchObject({
      refreshInterval: 10000,
      refreshWhenHidden: false,
      revalidateAll: true,
    });
  });

  it("requests the second page at the next offset and appends it", async () => {
    state.size = 2;
    state.pages = [
      { results: fullPage },
      { results: [run({ id: "run-99", triggerName: "Card watcher" })] },
    ];
    await renderPage();

    expect(state.keys[1]).toContain("offset=50");
    expect(screen.getByText("Card watcher")).toBeVisible();
  });
});

describe("Trigger runs restore", () => {
  it("revalidates when the page is restored from the back/forward cache", async () => {
    await renderRuns([run()]);

    firePageShow(true);

    expect(state.mutate).toHaveBeenCalledOnce();
  });

  it("does not revalidate on an ordinary page load", async () => {
    await renderRuns([run()]);

    firePageShow(false);

    expect(state.mutate).not.toHaveBeenCalled();
  });
});

describe("Trigger runs suppression", () => {
  it("marks a suppressed firing and explains that no Agent was started", async () => {
    await renderRuns([
      run({ status: "suppressed", stats: null, completedAt: null }),
    ]);

    expect(screen.getByText("Suppressed")).toBeInTheDocument();
    expect(screen.getByText(RUN_SUPPRESSED_NOTICE)).toBeInTheDocument();
  });

  it("does not link a suppressed firing, which has no run to open, but keeps its menu", async () => {
    await renderRuns([
      run({ status: "suppressed", stats: null, completedAt: null }),
    ]);

    expect(
      screen.queryByRole("link", { name: /Nightly digest/ }),
    ).not.toBeInTheDocument();
    await openDropdownMenu();
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent?.trim()),
    ).toEqual(["Edit trigger", "Copy run id"]);
  });

  it("leaves a run that happened without the suppression notice", async () => {
    await renderRuns([run()]);

    expect(screen.queryByText(RUN_SUPPRESSED_NOTICE)).not.toBeInTheDocument();
  });

  it("offers Suppressed among the status filters", async () => {
    await renderRuns([run()]);

    await act(async () => {
      await selectOption("All statuses", "Suppressed");
    });

    expect(window.location.search).toBe("?status=suppressed");
    expect(state.keys[0]).toContain("status=suppressed");
    expect(replaceSpy).not.toHaveBeenCalled();
  });
});

describe("Trigger runs truncation marker", () => {
  it("marks a run whose stats say it stopped at the output limit", async () => {
    await renderRuns([run({ stats: stats({ truncatedByTokenLimit: true }) })]);

    expect(screen.getByText(RUN_CUT_SHORT_NOTICE)).toBeInTheDocument();
  });

  it("marks a run whose stats say its loop was stopped short", async () => {
    await renderRuns([run({ stats: stats({ stoppedAtStepLimit: true }) })]);

    expect(screen.getByText(RUN_STEP_LIMIT_NOTICE)).toBeInTheDocument();
  });

  it("renders no marker for a run that finished cleanly", async () => {
    await renderRuns([run()]);

    expect(screen.queryByText(RUN_CUT_SHORT_NOTICE)).not.toBeInTheDocument();
    expect(screen.queryByText(RUN_STEP_LIMIT_NOTICE)).not.toBeInTheDocument();
  });

  it("leaves a no-progress failure reported as itself", async () => {
    await renderRuns([
      run({
        status: "failed",
        stats: stats({ steps: 4 }),
        errorMessage:
          "no_progress: tool 'listCards' produced the same result 3 times without making progress",
      }),
    ]);

    expect(
      screen.getByText(/no_progress: tool 'listCards'/),
    ).toBeInTheDocument();
    expect(screen.queryByText(RUN_STEP_LIMIT_NOTICE)).not.toBeInTheDocument();
  });
});

describe("Trigger runs stats", () => {
  it("shows how full the context got on the run's last step", async () => {
    await renderRuns([run({ stats: stats({ contextOccupancy: 42000 }) })]);

    expect(screen.getByText(/42K context/)).toBeInTheDocument();
  });

  it("shows no occupancy where the Provider reported no usage", async () => {
    await renderRuns([run()]);

    expect(screen.queryByText(/context/)).not.toBeInTheDocument();
  });

  it("keeps the token sums as their own figure beside occupancy", async () => {
    await renderRuns([run({ stats: stats({ contextOccupancy: 42000 }) })]);

    expect(screen.getByText(/100 in \/ 4\.1K out/)).toBeInTheDocument();
  });

  describe("cached-input breakdown", () => {
    it("shows the read and write counts in a tooltip on the token line", async () => {
      await renderRuns([
        run({
          stats: stats({ cacheReadTokens: 2_700, cacheWriteTokens: 150 }),
        }),
      ]);

      expect(screen.getByText(/100 in \/ 4\.1K out/)).toBeInTheDocument();
      vi.useFakeTimers();
      try {
        fireEvent.pointerMove(screen.getByText(/100 in \/ 4\.1K out/), {
          pointerType: "mouse",
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1000);
        });
        expect(
          screen.getByText("of which 2.7K read from cache"),
        ).toBeInTheDocument();
        expect(
          screen.getByText("of which 150 written to cache"),
        ).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps the token figures unchanged beside the breakdown", async () => {
      await renderRuns([
        run({
          stats: stats({ cacheReadTokens: 2_700, cacheWriteTokens: 150 }),
        }),
      ]);

      expect(screen.getByText(/100 in \/ 4\.1K out/)).toBeInTheDocument();
    });

    it("renders no cache tooltip where the Provider reported no cache detail", async () => {
      await renderRuns([run()]);

      expect(screen.queryByText(/read from cache/)).not.toBeInTheDocument();
      expect(screen.queryByText(/written to cache/)).not.toBeInTheDocument();
    });
  });

  it("shows the run's status, timing and event type", async () => {
    await renderRuns([run({ status: "failed", eventType: "card.created" })]);

    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByText("Event: card.created")).toBeInTheDocument();
    expect(screen.getByText("Duration: 10.0s")).toBeInTheDocument();
  });
});

describe("Trigger runs copy-run-id control", () => {
  const writeText = vi.fn();

  const stubClipboard = () =>
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

  beforeEach(() => {
    writeText.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal("isSecureContext", true);
  });

  afterEach(() => {
    Reflect.deleteProperty(document, "execCommand");
  });

  it("never renders the run id as visible text", async () => {
    await renderRuns([run()]);

    expect(screen.queryByText("run-1")).not.toBeInTheDocument();
  });

  it("offers the copy in the row's menu, not as an icon of its own", async () => {
    await renderRuns([run()]);

    expect(
      screen.queryByRole("button", { name: "Copy run id" }),
    ).not.toBeInTheDocument();
    await openDropdownMenu();
    expect(
      screen.getByRole("menuitem", { name: "Copy run id" }),
    ).toBeInTheDocument();
  });

  it("copies the full run id and shows a success toast", async () => {
    await renderRuns([run()]);

    await openDropdownMenu();
    stubClipboard();
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy run id" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("run-1"));
    expect(toastSuccessSpy).toHaveBeenCalledWith("Copied to clipboard");
  });

  it("shows an error toast when neither the clipboard nor the fallback copies", async () => {
    writeText.mockReset().mockRejectedValue(new Error("denied"));
    Object.defineProperty(document, "execCommand", {
      value: vi.fn(() => false),
      configurable: true,
    });
    await renderRuns([run()]);

    await openDropdownMenu();
    stubClipboard();
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy run id" }));

    await waitFor(() =>
      expect(toastErrorSpy).toHaveBeenCalledWith("Failed to copy to clipboard"),
    );
  });
});
