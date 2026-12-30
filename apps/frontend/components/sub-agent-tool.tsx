"use client";

import type { ToolUIPart } from "ai";
import Link from "next/link";
import type {
  DelegatedRequest,
  SubAgentActivity,
  SubAgentActivityEntry,
} from "@platypus/schemas";
import { ActivityRow, type ActivityRowEntry } from "./activity-row";
import { Button } from "./ui/button";
import { TurnNotice } from "./turn-notice";
import { useAuth } from "./auth-provider";
import { useStopAgentSession } from "@/hooks/use-stop-agent-session";
import { MessageResponse } from "./ai-elements/message";
import { Shimmer } from "./ai-elements/shimmer";
import { Tool, ToolContent, ToolHeader } from "./ai-elements/tool";
import { toolCallDurationMs } from "@/lib/tool-duration";
import { delegatedSessionIdFor } from "@/lib/delegated-sessions";
import { toolErrorText } from "@/lib/message-parts";
import { workspaceRoutes } from "@/lib/routes";
import { useMemo } from "react";

export const SUB_AGENT_CUT_SHORT_NOTICE =
  "Sub-Agent response cut short at the model's output limit.";

export const SUB_AGENT_STEP_LIMIT_NOTICE =
  "Sub-Agent response cut short at the step limit. Raise the Sub-Agent's Max steps to let it finish.";

function isSubAgentActivity(output: unknown): output is SubAgentActivity {
  return (
    typeof output === "object" &&
    output !== null &&
    "entries" in output &&
    Array.isArray((output as SubAgentActivity).entries)
  );
}

function extractSubAgentName(toolName: string): string {
  const prefix = "delegateTo";
  if (toolName.startsWith(prefix)) {
    const namePart = toolName.slice(prefix.length);
    return namePart.replace(/([A-Z])/g, " $1").trim();
  }
  return toolName;
}

function subAgentNameOf(toolPart: ToolUIPart): string {
  const toolName = toolPart.type.replace("tool-", "");
  if (toolName !== "delegate") return extractSubAgentName(toolName);
  const target = (toolPart.input as { subAgent?: string } | undefined)
    ?.subAgent;
  return target?.trim() || "Sub-Agent";
}

// why: stored Sessions still carry the old vocabulary, so it is translated, not rewritten
function toRowEntry(entry: SubAgentActivityEntry): ActivityRowEntry {
  return {
    type:
      entry.type === "thinking"
        ? "reasoning"
        : entry.type === "generating"
          ? "text"
          : entry.type,
    toolName: entry.toolName,
    status: entry.status,
    error: entry.error,
    text: entry.text,
  };
}

function compactEntries(entries: SubAgentActivityEntry[]): ActivityRowEntry[] {
  const result: ActivityRowEntry[] = [];

  for (const raw of entries) {
    const entry = toRowEntry(raw);
    const prev = result[result.length - 1];
    if (
      prev &&
      prev.status === "completed" &&
      entry.status === "completed" &&
      prev.type === entry.type &&
      prev.toolName === entry.toolName &&
      !prev.text &&
      !entry.text
    ) {
      prev.count = (prev.count ?? 1) + 1;
    } else {
      result.push({ ...entry });
    }
  }

  return result;
}

export const SUB_AGENT_STOPPED_NOTICE =
  "You stopped this task before it finished.";

export const SUB_AGENT_UNFINISHED_NOTICE = "This task did not finish.";

export const SUB_AGENT_WAITING_REQUEST_NOTICE =
  "Sent while the Sub-Agent was working. It reads this before its next step, or does it next.";

export const SUB_AGENT_JOINED_NOTICE =
  "Added to a request the Sub-Agent was already working on. One result covers both.";

export const SUB_AGENT_NOT_DONE_NOTICE =
  "This was not done, because the task ended before the Sub-Agent read it.";

export const SUB_AGENT_WAITING_RESULT_NOTICE =
  "The Agent will get this result with the next message.";

function ResponseBlock({ text, notice }: { text?: string; notice?: string }) {
  return (
    <div className="flex flex-col gap-2">
      <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
        Response
      </h4>
      {text ? (
        <div
          className="min-w-0 text-sm text-foreground"
          data-testid="sub-agent-response"
        >
          <MessageResponse>{text}</MessageResponse>
        </div>
      ) : null}
      {notice && <TurnNotice>{notice}</TurnNotice>}
    </div>
  );
}

type SubAgentToolProps = {
  toolPart: ToolUIPart;
  // why: resolving a duration needs both carriers, and the delegated Session id sits beside it
  messageMetadata?: unknown;
  cleared?: boolean;
  scope?: { orgId: string; workspaceId: string };
  // why: absent until the parent Session's delegated Sessions have loaded in full
  delegatedSessionIds?: ReadonlySet<string>;
  // why: a background Task's row reads the state of its own Turn, not the Tool output's
  requestStatus?: DelegatedRequest["status"];
  // why: sent while the Sub-Agent worked, and read into the Turn another request opened
  requestJoined?: boolean;
  waitingResult?: boolean;
  // why: a dead reply keeps its last preliminary row, so only an in-flight last assistant message has a running task
  isAwaitedReply?: boolean;
};

export function SubAgentTool({
  toolPart,
  messageMetadata,
  cleared,
  scope,
  delegatedSessionIds,
  requestStatus,
  requestJoined = false,
  waitingResult = false,
  isAwaitedReply = false,
}: SubAgentToolProps) {
  const input = toolPart.input as { task?: string };
  const output = toolPart.output as SubAgentActivity | string | null;
  const denied = toolPart.state === "output-denied";
  const subAgentName = subAgentNameOf(toolPart);
  const delegatedSessionId = delegatedSessionIdFor(
    messageMetadata,
    toolPart.toolCallId,
  );
  const delegatedSessionDeleted =
    delegatedSessionId !== undefined &&
    delegatedSessionIds !== undefined &&
    !delegatedSessionIds.has(delegatedSessionId);
  const delegatedSessionHref =
    delegatedSessionId && !delegatedSessionDeleted && scope
      ? workspaceRoutes(scope.orgId, scope.workspaceId).sessions.detail(
          delegatedSessionId,
        )
      : undefined;
  const activity = isSubAgentActivity(output) ? output : null;
  const errorText =
    toolErrorText(toolPart) ?? (activity?.failed ? activity.text : undefined);
  const stoppedByUser = activity?.stoppedByUser === true;
  const started = activity?.started === true;
  const backgroundStatus: DelegatedRequest["status"] | "deleted" | undefined =
    started ? (delegatedSessionDeleted ? "deleted" : requestStatus) : undefined;
  const backgroundRunning = backgroundStatus === "running";
  // why: a preliminary result has state output-available, so the output's terminal markers decide whether it is still running
  const activityRunning =
    activity !== null &&
    activity.text === undefined &&
    !stoppedByUser &&
    !started &&
    !activity.covered &&
    !activity.notDone;
  const awaitsResult =
    toolPart.state === "input-streaming" ||
    toolPart.state === "input-available" ||
    (toolPart.state === "output-available" && toolPart.preliminary === true) ||
    activityRunning;
  const isRunning = awaitsResult && isAwaitedReply;
  // why: a parent that waits says so in its own output, until the request is read or starts
  const waiting = started
    ? backgroundStatus === "waiting"
    : isRunning && activity?.requestId !== undefined;
  const notDone = started
    ? backgroundStatus === "not_done"
    : activity?.notDone === true;
  const joined = started ? requestJoined : activity?.covered === true;
  const rowRunning = started ? backgroundRunning || waiting : isRunning;
  const unfinished =
    awaitsResult && !isAwaitedReply && !denied && errorText == null;

  const { ownsWorkspace } = useAuth();
  const legacyText = typeof output === "string" ? output : null;
  const responseText = activity?.text ?? legacyText ?? undefined;
  // why: a finish names either the output ceiling or a step limit, never both
  const cutShortNotice = activity?.truncatedByTokenLimit
    ? SUB_AGENT_CUT_SHORT_NOTICE
    : activity?.stoppedAtStepLimit
      ? SUB_AGENT_STEP_LIMIT_NOTICE
      : undefined;
  const responseNotice = stoppedByUser
    ? SUB_AGENT_STOPPED_NOTICE
    : unfinished
      ? SUB_AGENT_UNFINISHED_NOTICE
      : cutShortNotice;
  const compacted = useMemo(
    () =>
      compactEntries(activity?.entries ?? []).map((entry) =>
        unfinished && entry.status === "running"
          ? { ...entry, status: "cancelled" as const }
          : entry,
      ),
    [activity, unfinished],
  );

  const isComplete =
    errorText != null ||
    unfinished ||
    started ||
    (activity
      ? activity.text !== undefined || stoppedByUser || joined || notDone
      : !isRunning && output != null);

  const backgroundState: ToolUIPart["state"] =
    backgroundStatus === "succeeded"
      ? "output-available"
      : backgroundStatus === "failed" || backgroundStatus === "deleted"
        ? "output-error"
        : "input-available";
  const effectiveState: ToolUIPart["state"] = denied
    ? "output-denied"
    : errorText
      ? "output-error"
      : started
        ? backgroundState
        : isComplete
          ? "output-available"
          : isRunning || activity
            ? "input-available"
            : toolPart.state;
  const statusLabel = waiting
    ? "Waiting"
    : notDone
      ? "Not done"
      : joined && rowRunning
        ? "Added"
        : started
          ? backgroundStatus === "succeeded"
            ? "Finished"
            : backgroundStatus === "failed"
              ? "Failed"
              : backgroundStatus === "deleted"
                ? "Deleted"
                : undefined
          : undefined;

  const requestNotice = notDone ? (
    <TurnNotice>{SUB_AGENT_NOT_DONE_NOTICE}</TurnNotice>
  ) : waiting || joined ? (
    <p className="text-xs">
      {waiting ? SUB_AGENT_WAITING_REQUEST_NOTICE : SUB_AGENT_JOINED_NOTICE}
    </p>
  ) : null;

  const { stop, stopPending } = useStopAgentSession({
    scope,
    agentSessionId: delegatedSessionId,
    running: rowRunning,
  });
  const canStop =
    ownsWorkspace &&
    rowRunning &&
    scope !== undefined &&
    delegatedSessionId !== undefined &&
    !delegatedSessionDeleted;

  return (
    <Tool>
      <ToolHeader
        type="tool-delegate"
        title={subAgentName}
        state={effectiveState}
        stopped={
          started
            ? notDone ||
              backgroundStatus === "cancelled" ||
              backgroundStatus === "deleted"
            : stoppedByUser || unfinished || notDone
        }
        started={waiting || (started && backgroundStatus === undefined)}
        statusLabel={statusLabel}
        durationMs={
          started
            ? undefined
            : toolCallDurationMs(
                toolPart.toolMetadata,
                messageMetadata,
                toolPart.toolCallId,
              )
        }
        cleared={cleared}
      />

      <ToolContent>
        <div className="flex flex-col gap-2">
          <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
            Task
          </h4>
          <div className="rounded-md bg-muted/50 p-3 text-sm">
            {input?.task || "No task description"}
          </div>
        </div>

        {!started && requestNotice}

        {started ? (
          <div className="flex flex-col gap-2 empty:hidden">
            {requestNotice}
            {backgroundStatus === "failed" && (
              <TurnNotice>{SUB_AGENT_UNFINISHED_NOTICE}</TurnNotice>
            )}
            {backgroundStatus === "cancelled" && (
              <TurnNotice>{SUB_AGENT_STOPPED_NOTICE}</TurnNotice>
            )}
            {waitingResult && !rowRunning && backgroundStatus !== "deleted" && (
              <TurnNotice>{SUB_AGENT_WAITING_RESULT_NOTICE}</TurnNotice>
            )}
          </div>
        ) : errorText ? (
          <div className="flex flex-col gap-2">
            <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
              Error
            </h4>
            <div className="rounded-md bg-destructive/10 p-3 text-destructive text-sm">
              {errorText}
            </div>
          </div>
        ) : activity && activity.entries.length > 0 ? (
          <>
            <div className="flex flex-col gap-1">
              <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
                Activity
              </h4>
              {compacted.map((entry, i) => (
                <ActivityRow key={i} entry={entry} />
              ))}
            </div>
            {responseText || responseNotice ? (
              <ResponseBlock text={responseText} notice={responseNotice} />
            ) : null}
          </>
        ) : !isComplete && !waiting ? (
          <Shimmer className="text-sm">Working...</Shimmer>
        ) : responseText || responseNotice ? (
          <ResponseBlock text={responseText} notice={responseNotice} />
        ) : null}

        {(delegatedSessionHref || canStop) &&
          !(started && backgroundStatus === "deleted") && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {delegatedSessionHref && (
                <Link
                  href={delegatedSessionHref}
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
                  aria-label={`Stop ${subAgentName}`}
                  onClick={() => void stop()}
                >
                  Stop
                </Button>
              )}
            </div>
          )}
      </ToolContent>
    </Tool>
  );
}
