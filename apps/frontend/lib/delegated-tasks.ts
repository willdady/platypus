import type {
  PlatypusUIMessage,
  TaskResultOutcome,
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

/**
 * The task text and Sub-Agent name recorded in a parent Session's own
 * delegation parts, keyed by the delegated Session id held in message metadata.
 */
export function delegatedTaskInfoById(
  messages: readonly PlatypusUIMessage[],
): Map<string, DelegatedTaskInfo> {
  const bySession = new Map<string, DelegatedTaskInfo>();
  for (const message of messages) {
    const mapping = message.metadata?.delegatedSessions;
    if (!mapping) continue;
    for (const [toolCallId, sessionId] of Object.entries(mapping)) {
      if (!sessionId) continue;
      const info = bySession.get(sessionId) ?? {};
      const part = message.parts.find(
        (candidate) =>
          "toolCallId" in candidate && candidate.toolCallId === toolCallId,
      );
      if (part && "input" in part) {
        const type = part.type;
        const input = part.input as
          | { subAgent?: string; task?: string }
          | undefined;
        if (type === "tool-delegate") {
          const name = input?.subAgent?.trim();
          if (name) info.agentName = name;
        } else if (type.startsWith("tool-delegateTo")) {
          info.agentName =
            info.agentName ?? subAgentNameFromToolType(type.slice(5));
        }
        if (typeof input?.task === "string") info.task = input.task;
      }
      bySession.set(sessionId, info);
    }
  }
  return bySession;
}

/** Delegated Sessions whose result part is already saved in the Transcript. */
export function deliveredTaskResultSessionIds(
  messages: readonly PlatypusUIMessage[],
): Set<string> {
  const delivered = new Set<string>();
  for (const message of messages) {
    for (const part of message.parts ?? []) {
      if (part.type !== "data-task-result") continue;
      const data = (part as { data?: { agentSessionId?: unknown } }).data;
      if (typeof data?.agentSessionId === "string") {
        delivered.add(data.agentSessionId);
      }
    }
  }
  return delivered;
}

/**
 * Finished Tasks whose result is still waiting in the parent's Inbox. A saved
 * `data-task-result` part counts as delivered, so a stale Inbox read never
 * keeps the row saying the result is waiting.
 */
export function waitingTaskResultSessionIds(
  entries: readonly InboxEntryView[],
  messages: readonly PlatypusUIMessage[],
): Set<string> {
  const delivered = deliveredTaskResultSessionIds(messages);
  const waiting = new Set<string>();
  for (const entry of entries) {
    if (
      entry.kind === "task_result" &&
      entry.state === "waiting" &&
      entry.taskAgentSessionId &&
      !delivered.has(entry.taskAgentSessionId)
    ) {
      waiting.add(entry.taskAgentSessionId);
    }
  }
  return waiting;
}

export const TASK_RESULT_OUTCOME_LABEL: Record<TaskResultOutcome, string> = {
  succeeded: "Finished",
  failed: "Failed",
  stopped: "Stopped",
};
