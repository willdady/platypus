"use client";

import { XIcon } from "lucide-react";
import type { RunEvent, TriggerRunDetail } from "@platypus/schemas";
import { IconAction } from "@/components/icon-action";
import { ListError } from "@/components/list-state";
import { LoadingRegion } from "@/components/list-skeletons";
import { RunTimeline } from "@/components/run-timeline";
import { Skeleton } from "@/components/ui/skeleton";
import type { Serialized } from "@/lib/api-write";

export function TriggerRunTimelinePanel({
  run,
  events,
  error,
  onRetry,
  onClose,
}: {
  run: Serialized<TriggerRunDetail> | undefined;
  events: RunEvent[] | undefined;
  error: unknown;
  onRetry: () => void;
  onClose: () => void;
}) {
  return (
    <section
      aria-label="Run timeline"
      className="flex size-full flex-col overflow-hidden"
    >
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h2 className="font-medium text-sm">Timeline</h2>
        <IconAction label="Close timeline panel" onClick={onClose}>
          <XIcon />
        </IconAction>
      </div>
      <div className="flex-1 overflow-y-auto p-4">
        {error && !run ? (
          <ListError error={error} subject="run details" onRetry={onRetry} />
        ) : !run ? (
          <LoadingRegion
            label="Loading run timeline"
            className="flex flex-col gap-2 py-2"
          >
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-10 w-full rounded-lg" />
          </LoadingRegion>
        ) : (
          <RunTimeline
            events={events ?? []}
            runStatus={run.status}
            eventsTruncated={run.eventsTruncated}
          />
        )}
      </div>
    </section>
  );
}
