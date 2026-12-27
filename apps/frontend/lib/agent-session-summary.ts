import {
  appliedTranscriptSummary as selectAppliedTranscriptSummary,
  isTranscriptSummaryUsable,
  type PlatypusUIMessage,
  type TranscriptSummary,
} from "@platypus/schemas";
import type { Serialized } from "./api-write";

export type AgentSessionTranscriptSummary = Serialized<TranscriptSummary>;

export type UsableTranscriptSummary = {
  summary: AgentSessionTranscriptSummary;
  anchorIndex: number;
};

export function isSummaryUsable(
  summary: Pick<AgentSessionTranscriptSummary, "anchorId" | "coveredIds">,
  messages: readonly PlatypusUIMessage[],
): boolean {
  return isTranscriptSummaryUsable(summary, messages, {
    allowLeafAnchor: true,
  });
}

export function appliedTranscriptSummary(
  messages: readonly PlatypusUIMessage[],
  summaries: readonly AgentSessionTranscriptSummary[] | undefined,
): UsableTranscriptSummary | undefined {
  return selectAppliedTranscriptSummary(messages, summaries, {
    allowLeafAnchor: true,
  });
}

export function latestReadingSummaryId(
  messages: readonly PlatypusUIMessage[],
): string | undefined {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const metadata = messages[i]?.metadata;
    if (metadata === undefined || !("contextOccupancy" in metadata)) continue;
    return metadata.summaryId;
  }
  return undefined;
}

export function occupancyIsStaleAfterSummary(
  messages: readonly PlatypusUIMessage[],
  summaries: readonly AgentSessionTranscriptSummary[] | undefined,
): boolean {
  const applied = appliedTranscriptSummary(messages, summaries);
  if (!applied) return false;
  return latestReadingSummaryId(messages) !== applied.summary.id;
}

export function summarisingStatusOf(
  messages: readonly PlatypusUIMessage[],
  turnInFlight: boolean,
): string | undefined {
  if (!turnInFlight) return undefined;
  const parts = messages.at(-1)?.parts ?? [];
  for (const part of parts) {
    if (part.type === "data-transcript-summary-status") return part.data.text;
  }
  return undefined;
}
