import {
  delegatedCallsOf,
  type PlatypusUIMessage,
  type TaskResultOutcome,
} from "@platypus/schemas";
import type { InboxEntryView } from "./agent-session-inbox";

export type DelegatedTaskInfo = { agentName?: string; task?: string };

function subAgentNameFromToolType(toolName: string): string | undefined {
  const prefix = "delegateTo";
  if (!toolName.startsWith(prefix)) return undefined;
  return toolName
    .slice(prefix.length)
    .replace(/([A-Z])/g, " $1")
    .trim();
}

// why: a Tool call id can repeat across replies, so a request is known by its Session too
export function delegatedCallKey(sessionId: string, toolCallId: string) {
  return `${sessionId}\n${toolCallId}`;
}

// why: the task text and Sub-Agent name live in the parent's delegation parts, not the delegated Session
export function delegatedTaskInfoByCall(
  messages: readonly PlatypusUIMessage[],
): Map<string, DelegatedTaskInfo> {
  const byCall = new Map<string, DelegatedTaskInfo>();
  for (const message of messages) {
    for (const [toolCallId, sessionId] of delegatedCallsOf([message])) {
      if (!sessionId) continue;
      const info: DelegatedTaskInfo = {};
      const part = message.parts.find(
        (candidate) =>
          "toolCallId" in candidate && candidate.toolCallId === toolCallId,
      );
      if (part && "input" in part) {
        const type = part.type;
        const input = part.input as
          { subAgent?: string; task?: string } | undefined;
        if (type === "tool-delegate") {
          const name = input?.subAgent?.trim();
          if (name) info.agentName = name;
        } else if (type.startsWith("tool-delegateTo")) {
          info.agentName = subAgentNameFromToolType(type.slice(5));
        }
        if (typeof input?.task === "string") info.task = input.task;
      }
      byCall.set(delegatedCallKey(sessionId, toolCallId), info);
      // why: for a Session with no record of its requests, which only ever held one
      byCall.set(sessionId, info);
    }
  }
  return byCall;
}

// why: a result with no Turn is known by the requests it names, so it marks only their rows
export function waitingResultIdsOf({
  taskTurnId,
  taskAgentSessionId,
  taskRequests,
}: InboxEntryView): string[] {
  if (taskTurnId) return [taskTurnId];
  if (!taskAgentSessionId) return [];
  return (
    taskRequests?.map(({ toolCallId }) =>
      delegatedCallKey(taskAgentSessionId, toolCallId),
    ) ?? [taskAgentSessionId]
  );
}

// why: subtract saved parts so a stale Inbox read never keeps the row saying the result waits
export function waitingTaskResults(
  entries: readonly InboxEntryView[],
  messages: readonly PlatypusUIMessage[],
): InboxEntryView[] {
  const delivered = new Set(
    messages.flatMap((message) =>
      (message.parts ?? []).flatMap((part) =>
        part.type === "data-task-result" ? [part.id] : [],
      ),
    ),
  );
  return entries.filter(
    (entry) =>
      entry.kind === "task_result" &&
      entry.state === "waiting" &&
      !delivered.has(entry.id),
  );
}

export const TASK_RESULT_OUTCOME_LABEL: Record<TaskResultOutcome, string> = {
  succeeded: "Finished",
  failed: "Failed",
  stopped: "Stopped",
};
