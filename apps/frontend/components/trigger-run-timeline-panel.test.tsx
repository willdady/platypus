import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { RunEvent, TriggerRunDetail } from "@platypus/schemas";
import {
  RUN_TIMELINE_EMPTY_NOTICE,
  RUN_TIMELINE_TRUNCATED_NOTICE,
} from "@/components/run-timeline";
import type { Serialized } from "@/lib/api-write";
import { triggerRunDetail } from "@/test/trigger-run-fixtures";
import { TriggerRunTimelinePanel } from "./trigger-run-timeline-panel";

const T0 = 1_767_258_000_000;

function serializedRun(
  over: Partial<TriggerRunDetail> = {},
): Serialized<TriggerRunDetail> {
  const detail = triggerRunDetail({
    id: "run-1",
    startedAt: new Date(T0),
    completedAt: new Date(T0 + 5_000),
    createdAt: new Date(T0),
    ...over,
  });
  return JSON.parse(JSON.stringify(detail)) as Serialized<TriggerRunDetail>;
}

function event(over: Partial<RunEvent> & { id: string }): RunEvent {
  return {
    runId: "run-1",
    parentEventId: null,
    seq: 0,
    type: "tool-call",
    toolName: "search",
    startedAt: T0,
    durationMs: 250,
    status: "completed",
    error: null,
    modelSwitch: null,
    childrenTruncated: false,
    ...over,
  };
}

function panel(
  props: {
    run?: Serialized<TriggerRunDetail>;
    events?: RunEvent[];
    error?: unknown;
  } = {},
) {
  return (
    <TriggerRunTimelinePanel
      run={props.run}
      events={props.events}
      error={props.error}
      onRetry={vi.fn()}
      onClose={vi.fn()}
    />
  );
}

describe("TriggerRunTimelinePanel", () => {
  it("shows the run's timeline inside a titled side panel with a close button", () => {
    const onClose = vi.fn();
    render(
      <TriggerRunTimelinePanel
        run={serializedRun()}
        events={[
          event({ id: "a", toolName: "search" }),
          event({
            id: "b",
            seq: 1,
            type: "text",
            toolName: null,
            startedAt: T0 + 250,
            durationMs: 50,
          }),
        ]}
        error={undefined}
        onRetry={vi.fn()}
        onClose={onClose}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Timeline" }),
    ).toBeInTheDocument();
    expect(screen.getByText("search")).toBeInTheDocument();
    expect(screen.getByText("Generating response...")).toBeInTheDocument();
    expect(screen.getByText("250ms")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Close timeline panel" }),
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("shows the timeline's empty and truncated notices", () => {
    const view = render(panel({ run: serializedRun(), events: [] }));

    expect(screen.getByText(RUN_TIMELINE_EMPTY_NOTICE)).toBeInTheDocument();

    view.rerender(
      panel({
        run: serializedRun({ eventsTruncated: true }),
        events: [event({ id: "a" })],
      }),
    );
    expect(screen.getByText(RUN_TIMELINE_TRUNCATED_NOTICE)).toBeInTheDocument();
  });

  it("shows a loading placeholder until the run detail arrives", () => {
    render(panel());

    expect(
      screen.getByRole("status", { name: "Loading run timeline" }),
    ).toBeInTheDocument();
  });

  it("shows the read failure with a retry when there is no run to show", () => {
    const onRetry = vi.fn();
    render(
      <TriggerRunTimelinePanel
        run={undefined}
        events={undefined}
        error={Object.assign(new Error("boom"), { status: 500 })}
        onRetry={onRetry}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/Failed to load run details/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("keeps showing the loaded timeline when a later refresh fails", () => {
    render(
      panel({
        run: serializedRun(),
        events: [event({ id: "a", toolName: "search" })],
        error: Object.assign(new Error("offline"), { status: 500 }),
      }),
    );

    expect(screen.getByText("search")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Retry" }),
    ).not.toBeInTheDocument();
  });
});
