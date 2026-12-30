import {
  DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
  contextTextSize,
  fallbackContextBudgetChars,
  nextTurnOccupancy,
  type PlatypusUIMessage,
} from "@platypus/schemas";
import {
  appliedTranscriptSummary,
  occupancyIsStaleAfterSummary,
  type AgentSessionTranscriptSummary,
} from "./agent-session-summary";

export const LONG_SESSION_CONTEXT_FRACTION = 0.5;
export const LONG_SESSION_QUIET_MS = 60 * 60 * 1000;

function lastReplyOccupancy(messages: readonly PlatypusUIMessage[]) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message?.role !== "assistant") continue;
    const metadata = message.metadata;
    if (metadata === undefined || !("contextOccupancy" in metadata)) {
      return undefined;
    }
    return metadata.contextOccupancy;
  }
  return undefined;
}

export function isLongAgentSession({
  messages,
  summaries,
  contextWindow,
  maxExtractedTextChars,
}: {
  messages: readonly PlatypusUIMessage[];
  summaries?: readonly AgentSessionTranscriptSummary[];
  contextWindow?: number;
  maxExtractedTextChars?: number;
}): boolean {
  if (occupancyIsStaleAfterSummary(messages, summaries)) return false;

  if (contextWindow !== undefined) {
    const projected = nextTurnOccupancy(lastReplyOccupancy(messages));
    if (projected !== undefined) {
      return projected >= contextWindow * LONG_SESSION_CONTEXT_FRACTION;
    }
  }

  const budget = fallbackContextBudgetChars(
    maxExtractedTextChars ?? DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
  );
  const applied = appliedTranscriptSummary(messages, summaries);
  const counted =
    applied === undefined ? messages : messages.slice(applied.anchorIndex + 1);
  return contextTextSize(counted) >= budget * LONG_SESSION_CONTEXT_FRACTION;
}
