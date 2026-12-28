"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTriggerRunDetail } from "@/hooks/use-trigger-run-detail";
import {
  statusBadge,
  TriggerRunNotices,
  TriggerRunStats,
  triggerRunDuration,
  triggerRunMenuActions,
} from "@/components/trigger-run-row";
import { ListError } from "@/components/list-state";
import { LoadingRegion } from "@/components/list-skeletons";
import { RowActionsMenu } from "@/components/row-actions-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime } from "@/lib/format-date";
import { formatRelativeTime } from "@/lib/relative-time";
import { workspaceRoutes } from "@/lib/routes";
import { cn } from "@/lib/utils";

export function TriggerRunStrip({
  orgId,
  workspaceId,
  runId,
  sessionLive,
  className,
}: {
  orgId: string;
  workspaceId: string;
  runId: string;
  sessionLive: boolean;
  className?: string;
}) {
  const scope = useMemo(() => ({ orgId, workspaceId }), [orgId, workspaceId]);
  const { data, error, mutate } = useTriggerRunDetail(scope, runId);
  const [statsOpen, setStatsOpen] = useState(false);
  const statsId = useId();
  const wasSessionLive = useRef(sessionLive);

  useEffect(() => {
    const ended = wasSessionLive.current && !sessionLive;
    wasSessionLive.current = sessionLive;
    if (ended) void mutate();
  }, [sessionLive, mutate]);

  const run = data?.run;
  const duration = run ? triggerRunDuration(run) : null;

  return (
    <section aria-label="Trigger run" className="shrink-0 border-b bg-muted/30">
      <div className="flex justify-center px-4 py-3">
        <div className={cn("min-w-0", className)}>
          {error && !run ? (
            <ListError
              error={error}
              subject="run details"
              onRetry={() => void mutate()}
            />
          ) : !run ? (
            <LoadingRegion
              label="Loading trigger run"
              className="flex flex-col gap-2"
            >
              <div className="flex items-center gap-2">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-badge w-16 rounded-full" />
              </div>
              <Skeleton className="h-3.5 w-64 max-w-full" />
              <Skeleton className="hidden h-3.5 w-56 max-w-full sm:block" />
            </LoadingRegion>
          ) : (
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <Link
                    href={workspaceRoutes(orgId, workspaceId).triggers.detail(
                      run.triggerId,
                    )}
                    className="min-w-0 break-words font-medium underline-offset-4 hover:underline"
                  >
                    {run.triggerName}
                  </Link>
                  {statusBadge(run.status)}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
                  <span>{formatDateTime(run.startedAt)}</span>
                  <span>{formatRelativeTime(run.startedAt)}</span>
                  {run.eventType && <span>Event: {run.eventType}</span>}
                  {duration && <span>Duration: {duration}</span>}
                </div>
                {run.stats && (
                  <>
                    <div className="mt-1 sm:hidden">
                      <button
                        type="button"
                        aria-expanded={statsOpen}
                        aria-controls={statsId}
                        onClick={() => setStatsOpen(!statsOpen)}
                        className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
                      >
                        {statsOpen ? "Hide stats" : "Show stats"}
                      </button>
                    </div>
                    <TriggerRunStats
                      stats={run.stats}
                      id={statsId}
                      className={cn(statsOpen ? "flex" : "hidden", "sm:flex")}
                    />
                  </>
                )}
                <TriggerRunNotices run={run} />
              </div>
              <div className="flex shrink-0 items-center">
                <RowActionsMenu
                  name={`${run.triggerName} run`}
                  actions={triggerRunMenuActions({
                    run,
                    orgId,
                    workspaceId,
                    viewTriggerRuns: true,
                  })}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
