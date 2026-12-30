"use client";

import Link from "next/link";
import type { TaskResultData } from "@platypus/schemas";
import { BotIcon, ChevronDownIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { workspaceRoutes } from "@/lib/routes";
import type { Scope } from "@/lib/api-write";
import { TASK_RESULT_OUTCOME_LABEL } from "@/lib/delegated-tasks";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./ui/collapsible";
import { MessageResponse } from "./ai-elements/message";
import { toolRowClassName, toolRowIconSlotClassName } from "./ai-elements/tool";

export function TaskResult({
  data,
  scope,
}: {
  data: TaskResultData;
  scope?: Scope;
}) {
  const href =
    scope?.orgId && scope.workspaceId
      ? workspaceRoutes(scope.orgId, scope.workspaceId).sessions.detail(
          data.agentSessionId,
        )
      : undefined;
  const notDone = (data.requests ?? []).filter((request) => request.notDone);
  return (
    <div
      className="flex min-w-0 items-start gap-2"
      data-testid="task-result"
      role="group"
      aria-label={`Result from ${data.agentName}`}
    >
      <Collapsible className="min-w-0 flex-1">
        <CollapsibleTrigger
          className={cn(
            toolRowClassName,
            "group transition-colors hover:text-foreground",
          )}
        >
          <span className={toolRowIconSlotClassName}>
            <BotIcon className="size-4" />
          </span>
          <span className="min-w-0 truncate">Result from {data.agentName}</span>
          <span className="inline-flex shrink-0 items-center gap-1 text-xs">
            {TASK_RESULT_OUTCOME_LABEL[data.outcome]}
          </span>
          <ChevronDownIcon
            className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-180"
            data-testid="task-result-chevron"
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-2 pl-8 text-muted-foreground text-sm">
          {data.text ? (
            <div className="text-foreground">
              <MessageResponse>{data.text}</MessageResponse>
            </div>
          ) : (
            <p>No text was written.</p>
          )}
          {notDone.length > 0 && (
            <div className="mt-2">
              <p>Not done:</p>
              <ul className="list-disc pl-5">
                {notDone.map(({ toolCallId, text }) => (
                  <li key={toolCallId}>{text}</li>
                ))}
              </ul>
            </div>
          )}
        </CollapsibleContent>
      </Collapsible>
      {href && (
        <Link
          href={href}
          className="mt-0.5 shrink-0 text-sm text-primary underline underline-offset-4 hover:text-primary/80"
        >
          Open session
        </Link>
      )}
    </div>
  );
}
