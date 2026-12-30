"use client";

import { useMemo } from "react";
import { TriangleAlert } from "lucide-react";
import type { RunEvent, TriggerRunStatus } from "@platypus/schemas";
import { ActivityRow, activityColor } from "@/components/activity-row";
import { ListState } from "@/components/list-state";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { TurnNotice } from "@/components/turn-notice";
import {
  barGeometry,
  layoutTimeline,
  type TimelineRow,
} from "@/lib/run-timeline";
import { formatToolDuration } from "@/lib/tool-duration";
import { cn } from "@/lib/utils";

export const RUN_TIMELINE_EMPTY_NOTICE =
  "No timeline was recorded for this run. Runs that finished before timelines were introduced, and runs that failed before their first step, have none.";

export const RUN_TIMELINE_TRUNCATED_NOTICE =
  "This run's timeline is incomplete: it recorded more events than are kept, or its final events could not be saved.";

export const UNKNOWN_DURATION_LABEL = "Unknown duration";

// why: the timeline's own width decides the split, not the viewport's — the side panel is narrower than the page
const TIMELINE_COLUMNS =
  "grid grid-cols-[minmax(0,11fr)_minmax(0,9fr)] gap-x-2 @min-[36rem]:grid-cols-[minmax(0,18rem)_1fr]";

function Bar({ row, totalMs }: { row: TimelineRow; totalMs: number }) {
  const { left, width } = barGeometry(row, totalMs);
  const style = { left: `${left * 100}%`, width: `${width * 100}%` };

  if (row.end.kind === "unknown") {
    return (
      <>
        <span
          className="absolute top-1 h-4 min-w-[3px] rounded-sm border border-dashed border-muted-foreground/60"
          style={style}
          aria-hidden
        />
        <span
          className="absolute top-1 ml-2 text-xs italic text-muted-foreground whitespace-nowrap"
          // why: clamp inside the bar column so the label never runs past the narrow panel
          style={{
            left: `min(${Math.min(left, 0.85) * 100}%, calc(100% - 7rem))`,
          }}
        >
          {UNKNOWN_DURATION_LABEL}
        </span>
      </>
    );
  }

  const failed = row.event.status === "error";
  const cancelled = row.event.status === "cancelled";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            "absolute top-1 h-4 min-w-[3px] rounded-sm",
            cancelled
              ? "bg-muted-foreground/40"
              : activityColor[row.event.type].bg,
            failed && "ring-2 ring-destructive",
            row.end.kind === "running" && "animate-pulse",
          )}
          style={style}
          role="img"
          aria-label={`${row.event.type} bar`}
        />
      </TooltipTrigger>
      <TooltipContent>
        Started at +{formatToolDuration(row.offsetMs)}
        {row.end.kind === "known" &&
          ` · took ${formatToolDuration(row.end.durationMs)}`}
      </TooltipContent>
    </Tooltip>
  );
}

export function RunTimeline({
  events,
  runStatus,
  eventsTruncated,
  now,
}: {
  events: RunEvent[];
  runStatus: TriggerRunStatus;
  eventsTruncated?: boolean;
  now?: number;
}) {
  const layout = useMemo(
    () => layoutTimeline(events, runStatus, now),
    [events, runStatus, now],
  );

  if (layout.rows.length === 0) {
    return <ListState variant="empty">{RUN_TIMELINE_EMPTY_NOTICE}</ListState>;
  }

  return (
    <div className="@container border rounded-lg overflow-hidden">
      <div
        className={cn(
          TIMELINE_COLUMNS,
          "items-center border-b bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground",
        )}
      >
        <span>Event</span>
        <span className="flex justify-between gap-2">
          <span className="whitespace-nowrap">0s</span>
          <span className="whitespace-nowrap">
            {formatToolDuration(layout.totalMs)}
          </span>
        </span>
      </div>
      <ol className="divide-y">
        {layout.rows.map((row) => (
          <li
            key={row.event.id}
            className={cn(TIMELINE_COLUMNS, "items-center px-3")}
            data-depth={row.depth}
          >
            <div
              className="min-w-0"
              style={{ paddingLeft: `${row.depth * 1.25}rem` }}
            >
              <ActivityRow
                entry={{
                  type: row.event.type,
                  toolName: row.event.toolName,
                  modelSwitch: row.event.modelSwitch,
                  // why: a run that ended never leaves a live event behind
                  status:
                    row.end.kind === "unknown" && row.event.status === "running"
                      ? "unknown"
                      : row.event.status,
                  error: row.event.error?.message
                    ? row.event.error.truncated
                      ? `${row.event.error.message}… (truncated)`
                      : row.event.error.message
                    : undefined,
                }}
                trailing={
                  row.end.kind === "known" ? (
                    <span className="text-xs text-muted-foreground shrink-0">
                      {formatToolDuration(row.end.durationMs)}
                    </span>
                  ) : undefined
                }
              />
              {row.event.childrenTruncated && (
                <p className="ml-5.5 mb-1 text-xs text-muted-foreground flex items-center gap-1">
                  <TriangleAlert className="size-3" />
                  Later events beneath this one were not recorded.
                </p>
              )}
            </div>
            <div className="relative h-6" aria-hidden={false}>
              <Bar row={row} totalMs={layout.totalMs} />
            </div>
          </li>
        ))}
      </ol>
      {eventsTruncated && (
        <TurnNotice className="m-3">{RUN_TIMELINE_TRUNCATED_NOTICE}</TurnNotice>
      )}
    </div>
  );
}
