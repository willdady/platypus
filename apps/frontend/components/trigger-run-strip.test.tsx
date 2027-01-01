import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { TriggerRunDetail } from "@platypus/schemas";
import { formatDateTime } from "@/lib/format-date";
import {
  serializedTriggerRunDetail,
  TRIGGER_RUN_FIXTURE_STARTED_AT,
} from "@/test/trigger-run-fixtures";
import { formatTokens } from "@/lib/context-window";
import {
  RUN_CUT_SHORT_NOTICE,
  RUN_STEP_LIMIT_NOTICE,
} from "@/components/turn-notice";
import { openDropdownMenu } from "@/test/test-utils";
import type { Serialized } from "@/lib/api-write";
import { TriggerRunStrip } from "./trigger-run-strip";

const copied = vi.hoisted(() => vi.fn<(id: string) => void>());

vi.mock("@/lib/clipboard", () => ({
  copyWithToast: (value: string) => {
    copied(value);
  },
}));

const T0 = TRIGGER_RUN_FIXTURE_STARTED_AT;

function serialized(over: Partial<TriggerRunDetail> = {}) {
  return serializedTriggerRunDetail(over);
}

function strip(
  props: {
    run?: Serialized<TriggerRunDetail>;
    error?: unknown;
    onRetry?: () => void;
  } = {},
) {
  return (
    <TriggerRunStrip
      orgId="org-1"
      workspaceId="ws-1"
      detail={{
        run: props.run,
        error: props.error,
        onRetry: props.onRetry ?? vi.fn(),
      }}
    />
  );
}

beforeEach(() => {
  copied.mockReset();
});

describe("TriggerRunStrip", () => {
  it("shows the Trigger, status and every detail the run row shows", () => {
    const startedAt = new Date(Date.now() - 120_000);
    render(
      strip({
        run: serialized({
          startedAt,
          completedAt: new Date(startedAt.getTime() + 90_000),
          eventType: "card.created",
          stats: {
            steps: 3,
            toolCalls: [{ name: "search", count: 2 }],
            inputTokens: 1_200,
            outputTokens: 345,
            contextOccupancy: 5_000,
          },
        }),
      }),
    );

    expect(
      screen.getByRole("link", { name: "Nightly digest" }),
    ).toHaveAttribute("href", "/org-1/workspace/ws-1/triggers/trigger-1");
    expect(screen.getByText("Success")).toBeInTheDocument();
    expect(screen.getByText(formatDateTime(startedAt))).toBeInTheDocument();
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
    render(
      strip({
        run: serialized({
          status,
          completedAt:
            status === "running" || status === "pending" ? null : new Date(T0),
        }),
      }),
    );

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("shows a failed run's error message", () => {
    render(
      strip({
        run: serialized({
          status: "failed",
          errorMessage: "The model call failed",
        }),
      }),
    );

    expect(screen.getByText("The model call failed")).toBeInTheDocument();
  });

  it("shows run notices, tool warnings and a suppressed notice", () => {
    render(
      strip({
        run: serialized({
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
      }),
    );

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
    render(
      strip({
        run: serialized({ status: "suppressed", stats: null }),
      }),
    );

    expect(
      screen.getByText(
        "Suppressed: this trigger ran too often for this record, so no Agent was started.",
      ),
    ).toBeInTheDocument();
  });

  it("lets a phone reader expand and collapse the stats", () => {
    render(
      strip({
        run: serialized({
          stats: {
            steps: 1,
            toolCalls: [],
            inputTokens: 10,
            outputTokens: 5,
          },
        }),
      }),
    );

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
    render(strip({ run: serialized() }));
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
    const onRetry = vi.fn();
    render(
      strip({
        error: Object.assign(new Error("boom"), { status: 500 }),
        onRetry,
      }),
    );

    expect(screen.getByText(/Failed to load run details/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("keeps the last details when a refresh fails after the run loaded", () => {
    render(
      strip({
        run: serialized({
          unloadedToolSets: [
            { toolSetId: "mcp-1", name: "Jira", reason: "unreachable" },
          ],
        }),
        error: Object.assign(new Error("offline"), { status: 500 }),
      }),
    );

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

  it("shows the updated run when its props change", () => {
    const view = render(
      strip({ run: serialized({ status: "running", completedAt: null }) }),
    );
    expect(screen.getByText("Running")).toBeInTheDocument();

    view.rerender(
      strip({
        run: serialized({
          status: "failed",
          errorMessage: "The model call failed",
        }),
      }),
    );

    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByText("The model call failed")).toBeInTheDocument();
  });
});
