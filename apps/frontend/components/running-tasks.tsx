"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDownIcon, ClockIcon, PlusIcon } from "lucide-react";
import { Button } from "./ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./ui/collapsible";
import { useStopAgentSession } from "@/hooks/use-stop-agent-session";
import { useStopAgentSessionTasks } from "@/hooks/use-stop-agent-session-tasks";
import { useEndedTaskIds } from "@/hooks/use-ended-task-ids";
import { workspaceRoutes } from "@/lib/routes";
import type { Scope } from "@/lib/api-write";
import type { RunningTask } from "@/hooks/use-delegated-tasks";
import { cn } from "@/lib/utils";

function RequestState({ children }: { children: string }) {
  return (
    <span className="shrink-0 text-muted-foreground text-xs">{children}</span>
  );
}

function RunningTaskRow({
  task,
  scope,
  canStop,
  onStopped,
}: {
  task: RunningTask;
  scope: Scope;
  canStop: boolean;
  onStopped?: () => void;
}) {
  const { stop, stopPending } = useStopAgentSession({
    scope,
    agentSessionId: task.agentSessionId,
    running: true,
    onStopped,
  });
  const href =
    scope.orgId && scope.workspaceId
      ? workspaceRoutes(scope.orgId, scope.workspaceId).sessions.detail(
          task.agentSessionId,
        )
      : undefined;
  return (
    <li className="flex min-w-0 flex-col gap-1 rounded-md border bg-background/60 px-2.5 py-2 sm:flex-row sm:items-center sm:gap-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 font-medium text-foreground">
            {task.agentName}
          </span>
          <span
            className="min-w-0 flex-1 truncate text-muted-foreground"
            title={task.task}
          >
            {task.task}
          </span>
          {task.waiting && <RequestState>Waiting</RequestState>}
        </div>
        {task.added && (
          <ul
            aria-label={`Added to ${task.agentName}'s task`}
            className="flex min-w-0 flex-col gap-0.5"
          >
            {task.added.map((request) => (
              <li
                key={request.id}
                className="flex min-w-0 items-baseline gap-2 text-muted-foreground"
              >
                <PlusIcon
                  aria-hidden
                  className="size-3.5 shrink-0 self-center"
                />
                <span className="min-w-0 flex-1 truncate" title={request.task}>
                  {request.task}
                </span>
                <RequestState>
                  {request.waiting ? "Waiting" : "Read"}
                </RequestState>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {href && (
          <Link
            href={href}
            className="text-sm text-primary underline underline-offset-4 hover:text-primary/80"
          >
            Open session
          </Link>
        )}
        {canStop && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={stopPending}
            aria-label={`Stop ${task.agentName}`}
            onClick={() => void stop()}
          >
            Stop
          </Button>
        )}
      </div>
    </li>
  );
}

export function RunningTasks({
  tasks,
  scope,
  canStop,
  canStopAll = canStop,
  onStopped,
  agentSessionId,
}: {
  tasks: readonly RunningTask[];
  scope: Scope;
  canStop: boolean;
  canStopAll?: boolean;
  onStopped?: () => void;
  agentSessionId: string;
}) {
  const ended = useEndedTaskIds(
    tasks.map((task) => task.id),
    agentSessionId,
  );
  const [announcement, setAnnouncement] = useState({ text: "", sequence: 0 });
  const { stopAll, stopping } = useStopAgentSessionTasks({
    scope,
    agentSessionId,
    taskIds: tasks.map((task) => task.id),
    onStopped,
    onStarted: () =>
      setAnnouncement((current) => ({
        text: "Stopping tasks.",
        sequence: current.sequence + 1,
      })),
  });
  const lastEndedSequence = useRef(0);
  useEffect(() => {
    if (ended.sequence === lastEndedSequence.current) return;
    lastEndedSequence.current = ended.sequence;
    const endedText =
      ended.ids.length === 1
        ? "A task ended."
        : `${ended.ids.length} tasks ended.`;
    const remaining =
      tasks.length === 0
        ? "No tasks are running."
        : tasks.length === 1
          ? "1 task running."
          : `${tasks.length} tasks are running.`;
    setAnnouncement((current) => ({
      text: `${endedText} ${remaining}`,
      sequence: current.sequence + 1,
    }));
  }, [ended.sequence, ended.ids.length, tasks.length]);

  useEffect(() => {
    if (!announcement.text) return;
    const timer = setTimeout(
      () => setAnnouncement((current) => ({ ...current, text: "" })),
      1000,
    );
    return () => clearTimeout(timer);
  }, [announcement.text, announcement.sequence]);

  const countLabel =
    tasks.length === 1 ? "1 task running" : `${tasks.length} tasks running`;

  return (
    <>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        <span key={announcement.sequence}>{announcement.text}</span>
      </div>
      {tasks.length > 0 && (
        <Collapsible
          className="mb-2 min-w-0 rounded-md border bg-muted/40 px-3 py-1.5 text-sm"
          data-testid="running-tasks"
        >
          <div className="flex min-w-0 items-center gap-2">
            <CollapsibleTrigger className="group flex min-w-0 flex-1 items-center gap-2 text-left text-muted-foreground transition-colors hover:text-foreground">
              <ClockIcon className="size-4 shrink-0 animate-pulse" />
              <span className="min-w-0 flex-1">{countLabel}</span>
              <ChevronDownIcon
                className={cn(
                  "size-4 shrink-0 transition-transform",
                  "group-data-[state=open]:rotate-180",
                )}
                data-testid="running-tasks-chevron"
              />
            </CollapsibleTrigger>
            {canStopAll && tasks.length >= 2 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={stopping}
                aria-busy={stopping || undefined}
                className="shrink-0 whitespace-nowrap"
                onClick={stopAll}
              >
                {stopping ? "Stopping tasks..." : "Stop all tasks"}
              </Button>
            )}
          </div>
          <CollapsibleContent className="mt-2">
            <ul className="flex flex-col gap-1.5">
              {tasks.map((task) => (
                <RunningTaskRow
                  key={task.id}
                  task={task}
                  scope={scope}
                  canStop={canStop}
                  onStopped={onStopped}
                />
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      )}
    </>
  );
}
