import type {
  AgentSession,
  AgentSessionStatus as RunStatus,
  PlatypusUIMessage,
} from "@platypus/schemas";
import { isToolUIPart } from "ai";
import type { ChatStatus as TurnStatus } from "ai";
import { AGENT_SESSION_LIST_POLL_INTERVAL_MS } from "./agent-session-list-poll";
import type { InboxEntryView } from "./agent-session-inbox";
import type { Serialized } from "./api-write";
import { waitingTaskResultSessionIds } from "./delegated-tasks";
import { delegatedSessionIdsFromMessages } from "./delegated-sessions";

export const TURN_POLL_INTERVAL_MS = 1_000;

export const INBOX_POLL_INTERVAL_MS = 1_000;

export function inboxPollIntervalMs({
  waiting,
  ownTurnLive,
  taskRunning = false,
  resultWaiting = false,
}: {
  waiting: boolean;
  ownTurnLive: boolean;
  taskRunning?: boolean;
  resultWaiting?: boolean;
}): number {
  if (ownTurnLive) return 0;
  if (waiting) return INBOX_POLL_INTERVAL_MS;
  return taskRunning || resultWaiting ? AGENT_SESSION_LIST_POLL_INTERVAL_MS : 0;
}

export function awaitsToolApproval(
  messages: readonly PlatypusUIMessage[],
): boolean {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant") return false;
  return last.parts.some(
    (part) => isToolUIPart(part) && part.state === "approval-requested",
  );
}

export function resultWaitingForAutomaticReply({
  sessionStatus,
  automaticRepliesPaused,
  messages,
  inboxEntries,
  lastActiveAt,
}: {
  sessionStatus: RunStatus | undefined;
  automaticRepliesPaused?: "limit" | "stopped" | null;
  messages: readonly PlatypusUIMessage[];
  inboxEntries: readonly InboxEntryView[];
  lastActiveAt?: string | Date | null;
}): boolean {
  if (automaticRepliesPaused != null) return false;
  if (awaitsToolApproval(messages)) return false;
  // why: a stopped Task's result never starts an automatic reply
  const replyableEntries = inboxEntries.filter(
    (entry) =>
      entry.kind !== "task_result" ||
      entry.taskOutcome === "succeeded" ||
      entry.taskOutcome === "failed",
  );
  const waiting = waitingTaskResultSessionIds(replyableEntries, messages);
  const delegated = delegatedSessionIdsFromMessages(messages);
  const waitingOnPath = replyableEntries.filter(
    (entry) =>
      entry.kind === "task_result" &&
      entry.state === "waiting" &&
      entry.taskAgentSessionId !== null &&
      waiting.has(entry.taskAgentSessionId) &&
      delegated.has(entry.taskAgentSessionId),
  );
  if (waitingOnPath.length === 0) return false;
  if (sessionStatus !== "failed") return true;
  // why: mirrors failedRunAllowsRetry — only a result newer than the failed Turn may retry
  if (lastActiveAt == null) return false;
  const lastActiveAtMs = new Date(lastActiveAt).getTime();
  return waitingOnPath.some(
    (entry) => new Date(entry.createdAt).getTime() > lastActiveAtMs,
  );
}

export function isRunOver(status: RunStatus | undefined): boolean {
  return (
    status === "succeeded" || status === "failed" || status === "cancelled"
  );
}

export function isTurnInFlight(status: TurnStatus): boolean {
  return status === "submitted" || status === "streaming";
}

export type RunBelief = {
  runStatus: RunStatus | undefined;
  turnStatus: TurnStatus;
  turnEstablished: boolean;
};

export function runMayBeLive({
  runStatus,
  turnStatus,
  turnEstablished,
}: RunBelief): boolean {
  if (runStatus === "running") return true;
  if (isTurnInFlight(turnStatus)) return true;
  return turnStatus === "error" && turnEstablished && !isRunOver(runStatus);
}

export function isRunHeldElsewhere(belief: RunBelief): boolean {
  return runMayBeLive(belief) && !isTurnInFlight(belief.turnStatus);
}

export function turnPollIntervalMs(
  belief: RunBelief,
  inboxWaiting = false,
  taskRunning = false,
  resultWaiting = false,
): number {
  if (isTurnInFlight(belief.turnStatus)) return 0;
  if (isRunHeldElsewhere(belief)) return TURN_POLL_INTERVAL_MS;
  if (inboxWaiting) return TURN_POLL_INTERVAL_MS;
  return taskRunning || resultWaiting ? AGENT_SESSION_LIST_POLL_INTERVAL_MS : 0;
}

export type TurnErrorTreatment = "none" | "recovering" | "failure";

export function classifyTurnError({
  error,
  ...belief
}: RunBelief & { error: Error | undefined }): TurnErrorTreatment {
  if (!error) return "none";
  if (!belief.turnEstablished) return "failure";
  if (belief.runStatus === "failed") return "failure";
  return runMayBeLive(belief) ? "recovering" : "none";
}

export function composerTurnStatus(
  belief: RunBelief,
  treatment: TurnErrorTreatment,
): TurnStatus {
  if (isRunHeldElsewhere(belief)) return "streaming";
  if (belief.turnStatus === "error" && treatment !== "failure") return "ready";
  return belief.turnStatus;
}

export type TranscriptExtent = {
  messages: number;
  parts: number;
  textLength: number;
};

export function transcriptExtent(
  messages: readonly PlatypusUIMessage[] | undefined,
): TranscriptExtent {
  const extent: TranscriptExtent = { messages: 0, parts: 0, textLength: 0 };
  if (!messages) return extent;
  extent.messages = messages.length;
  for (const message of messages) {
    const parts = message.parts ?? [];
    extent.parts += parts.length;
    for (const part of parts) {
      const text: unknown = (part as { text?: unknown }).text;
      if (typeof text === "string") extent.textLength += text.length;
    }
  }
  return extent;
}

export function snapshotMayLand(
  snapshot: readonly PlatypusUIMessage[],
  held: readonly PlatypusUIMessage[],
  runStatus: RunStatus | undefined,
): boolean {
  if (isRunOver(runStatus)) return true;
  const leaf = snapshot.at(-1);
  const heldLeaf = held.at(-1);
  if (leaf && heldLeaf && leaf.id === heldLeaf.id) {
    const next = transcriptExtent([leaf]);
    const current = transcriptExtent([heldLeaf]);
    return next.parts >= current.parts && next.textLength >= current.textLength;
  }
  return !held.some((message) => message.id === leaf?.id);
}

export function unsavedMessages(
  held: readonly PlatypusUIMessage[],
  saved: readonly PlatypusUIMessage[],
): PlatypusUIMessage[] {
  const savedIds = new Set(saved.map((message) => message.id));
  const lastKept = held.findLastIndex(
    (message) => message.role !== "user" || savedIds.has(message.id),
  );
  return held.slice(lastKept + 1);
}

export function snapshotMessages(
  agentSession: Serialized<AgentSession> | null | undefined,
): PlatypusUIMessage[] | undefined {
  return agentSession?.messages;
}
