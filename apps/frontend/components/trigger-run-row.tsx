"use client";

import Link from "next/link";
import { formatDateTime } from "@/lib/format-date";
import { formatRelativeTime } from "@/lib/relative-time";
import { workspaceRoutes } from "@/lib/routes";
import type { Serialized } from "@/lib/api-write";
import type { TriggerRunWithTrigger } from "@platypus/schemas";
import { RowActionsMenu } from "@/components/row-actions-menu";
import {
  statusBadge,
  TriggerRunNotices,
  TriggerRunStats,
  triggerRunDuration,
  triggerRunMenuActions,
} from "@/components/trigger-run-parts";

export function triggerRunDetailHref(
  orgId: string,
  workspaceId: string,
  runId: string,
) {
  return workspaceRoutes(orgId, workspaceId).triggerRuns.detail(runId);
}

export function TriggerRunRow({
  run,
  orgId,
  workspaceId,
  linkToDetail = true,
}: {
  run: Serialized<TriggerRunWithTrigger>;
  orgId: string;
  workspaceId: string;
  linkToDetail?: boolean;
}) {
  const routes = workspaceRoutes(orgId, workspaceId);
  const isLink = linkToDetail && run.status !== "suppressed";
  const duration = triggerRunDuration(run);

  const sessionHref =
    !linkToDetail && run.status !== "suppressed" && run.status !== "pending"
      ? routes.sessions.detail(run.id)
      : undefined;

  // why: min-w-0, or a long name pushes the actions off the right edge
  const rowBody = (
    <div className="flex items-center gap-4 justify-between">
      <div
        role="group"
        aria-label={`${run.triggerName} run details`}
        className="min-w-0 flex-1"
      >
        <p className="font-medium break-words">{run.triggerName}</p>
        <div className="my-1 flex">{statusBadge(run.status)}</div>
        <p className="text-sm">{formatDateTime(run.startedAt)}</p>
        <p className="text-sm text-muted-foreground">
          {formatRelativeTime(run.startedAt)}
        </p>
        {run.eventType && (
          <p className="text-sm text-muted-foreground">
            Event: {run.eventType}
          </p>
        )}
        {duration && (
          <p className="text-sm text-muted-foreground">Duration: {duration}</p>
        )}
        <TriggerRunStats stats={run.stats} />
        <TriggerRunNotices run={run} />
      </div>
      <div className="flex items-center shrink-0">
        <RowActionsMenu
          name={`${run.triggerName} run`}
          actions={triggerRunMenuActions({
            run,
            orgId,
            workspaceId,
            sessionHref,
            viewTriggerRuns: !linkToDetail,
          })}
        />
      </div>
    </div>
  );

  if (!isLink) {
    return <div className="p-4">{rowBody}</div>;
  }

  return (
    <Link
      className="block p-4 transition-colors hover:bg-accent/50"
      href={triggerRunDetailHref(orgId, workspaceId, run.id)}
    >
      {rowBody}
    </Link>
  );
}
