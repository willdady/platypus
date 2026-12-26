import { taskResultOutcomeSchema } from "@platypus/schemas";
import { env } from "../env.ts";
import type { PlatypusUIMessage } from "../types.ts";
import { isSteeringMessagePart } from "./steering-message-parts.ts";

export type AutomaticTurnWaitingEntry = {
  kind: string;
  state: string;
  taskAgentSessionId: string | null;
  taskOutcome: string | null;
  createdAt: Date;
};

export type AutomaticRepliesPaused = "limit" | "stopped" | null;

export const delegatedSessionIdsOnPath = (
  messages: readonly PlatypusUIMessage[],
): Set<string> => {
  const ids = new Set<string>();
  for (const message of messages) {
    const mapping = message.metadata?.delegatedSessions;
    if (!mapping) continue;
    for (const id of Object.values(mapping)) {
      if (typeof id === "string" && id.length > 0) ids.add(id);
    }
  }
  return ids;
};

export const countAutomaticTurns = (
  messages: readonly PlatypusUIMessage[],
): number => {
  let count = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    if (message.role === "user") break;
    if (message.parts.some(isSteeringMessagePart)) break;
    if (message.metadata?.automatic === true) count += 1;
  }
  return count;
};

export const deliverableWaitingTaskResults = ({
  messages,
  waiting,
}: {
  messages: readonly PlatypusUIMessage[];
  waiting: readonly AutomaticTurnWaitingEntry[];
}): {
  deliverable: AutomaticTurnWaitingEntry[];
  trigger: AutomaticTurnWaitingEntry[];
} => {
  const delegatedIds = delegatedSessionIdsOnPath(messages);
  const deliverable: AutomaticTurnWaitingEntry[] = [];
  const trigger: AutomaticTurnWaitingEntry[] = [];
  for (const entry of waiting) {
    if (
      entry.kind !== "task_result" ||
      entry.state !== "waiting" ||
      entry.taskAgentSessionId === null ||
      !delegatedIds.has(entry.taskAgentSessionId)
    ) {
      continue;
    }
    const outcome = taskResultOutcomeSchema.safeParse(entry.taskOutcome);
    if (!outcome.success) continue;
    deliverable.push(entry);
    if (outcome.data !== "stopped") trigger.push(entry);
  }
  return { deliverable, trigger };
};

const createdAfterLastTurn = (
  entry: AutomaticTurnWaitingEntry,
  lastTurnAt: Date | null,
): boolean =>
  lastTurnAt === null || entry.createdAt.getTime() > lastTurnAt.getTime();

const failedRunAllowsRetry = (
  status: string,
  lastTurnAt: Date | null,
  trigger: readonly AutomaticTurnWaitingEntry[],
): boolean =>
  status !== "failed" ||
  trigger.some((entry) => createdAfterLastTurn(entry, lastTurnAt));

export const automaticTurnMayStart = ({
  session,
  messages,
  waiting,
  maxTurns = env().MAX_AUTOMATIC_TURNS,
}: {
  session: { status: string; lastTurnAt: Date | null };
  messages: readonly PlatypusUIMessage[];
  waiting: readonly AutomaticTurnWaitingEntry[];
  maxTurns?: number;
}): boolean => {
  const { trigger } = deliverableWaitingTaskResults({ messages, waiting });
  if (trigger.length === 0) return false;
  if (session.status === "cancelled") return false;
  if (!failedRunAllowsRetry(session.status, session.lastTurnAt, trigger)) {
    return false;
  }
  return countAutomaticTurns(messages) < maxTurns;
};

export const automaticRepliesPausedFor = ({
  session,
  messages,
  waiting,
  maxTurns = env().MAX_AUTOMATIC_TURNS,
}: {
  session: { status: string; lastTurnAt: Date | null };
  messages: readonly PlatypusUIMessage[];
  waiting: readonly AutomaticTurnWaitingEntry[];
  maxTurns?: number;
}): AutomaticRepliesPaused => {
  const { trigger } = deliverableWaitingTaskResults({ messages, waiting });
  if (trigger.length === 0) return null;
  if (session.status === "cancelled") return "stopped";
  if (!failedRunAllowsRetry(session.status, session.lastTurnAt, trigger)) {
    return null;
  }
  return countAutomaticTurns(messages) >= maxTurns ? "limit" : null;
};
