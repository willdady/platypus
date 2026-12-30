"use client";

import { XIcon } from "lucide-react";
import type { RunEvent } from "@platypus/schemas";
import { IconAction } from "@/components/icon-action";
import { LoadingRegion } from "@/components/list-skeletons";
import { RunTimeline } from "@/components/run-timeline";
import {
  TriggerRunDetailFallback,
  type TriggerRunDetailState,
} from "@/components/trigger-run-parts";
import { Skeleton } from "@/components/ui/skeleton";

export function TriggerRunTimelinePanel({
  detail,
  events,
  onClose,
}: {
  detail: TriggerRunDetailState;
  events: RunEvent[] | undefined;
  onClose: () => void;
}) {
  const run = detail.run;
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
        {run ? (
          <RunTimeline
            events={events ?? []}
            runStatus={run.status}
            eventsTruncated={run.eventsTruncated}
          />
        ) : (
          <TriggerRunDetailFallback
            detail={detail}
            loading={
              <LoadingRegion
                label="Loading run timeline"
                className="flex flex-col gap-2 py-2"
              >
                <Skeleton className="h-10 w-full rounded-lg" />
                <Skeleton className="h-10 w-full rounded-lg" />
                <Skeleton className="h-10 w-full rounded-lg" />
              </LoadingRegion>
            }
          />
        )}
      </div>
    </section>
  );
}
