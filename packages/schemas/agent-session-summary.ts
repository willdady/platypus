import { z } from "zod";
import type { PlatypusUIMessage } from "./agent-session-ui-message.ts";

/**
 * A **Transcript summary** (GLOSSARY.md, ADR-0041): a durable condensation of a
 * Session's older Transcript that model calls receive in place of the messages it
 * covers. Rows are never updated; a new row supersedes — never rewrites — an
 * older one.
 *
 * The shape the API returns. The row's full record (covered ids, stats) is
 * what makes each summary self-describing: whether a summary is usable on the
 * current Active path is a pure read-time check against what it covered, and
 * `stats` carries the model and token counts the divider shows as the
 * summary's cost (issue #1733).
 *
 * Absent here deliberately: the summary is never an `agent_session_message`. It renders
 * as a divider between the coverage and the kept tail, and its `stats` appear
 * only there, in the divider's expanded panel — they belong to no turn's Token
 * usage.
 */
export type TranscriptSummary = {
  id: string;
  /** The Session the summary belongs to; deleting the Session cascades to it. */
  agentSessionId: string;
  /**
   * The last message the summary covers — always an assistant message: a turn
   * boundary. The message that follows it is always a user message, which is
   * what lets the summary text ride the first kept message as a leading text
   * part rather than becoming a message of its own.
   */
  anchorId: string;
  /**
   * The ids of the live Active-path messages from the root to the anchor, in
   * order, as they stood when the summary was taken. A later Delete inside the
   * range is detected against this at read time — nothing is invalidated by a
   * write.
   */
  coveredIds: string[];
  text: string;
  /** What produced the summary, and at what reading — see `TranscriptSummaryStats`. */
  stats: TranscriptSummaryStats | null;
  createdAt: Date;
};

/**
 * What a summary pass recorded about itself. Written from day one so the
 * divider can show what a summary cost (issue #1733) rather than facing usage
 * that was not recorded, and so a cheaper summariser model can be introduced as
 * a resolver change rather than a schema change (ADR-0041, "Deferred").
 */
export type TranscriptSummaryStats = {
  /**
   * The model that wrote the summary — the Session's own resolved model
   * (resolved id, not the Agent reference), passed into the summariser as a
   * parameter rather than read inside it.
   */
  modelId: string;
  /** The vendor's input token count for the summary call. */
  inputTokens: number;
  /** The vendor's output token count for the summary call. */
  outputTokens: number;
  /**
   * The occupancy reading the summary was triggered from — the Projected
   * occupancy of the turn whose finish crossed the trigger, or of the turn the
   * backstop fired on. The summary's own output is never part of the trigger
   * reading, so no "after" occupancy is recorded: it cannot be measured
   * without an estimate (ADR-0018).
   */
  triggeredFromOccupancy: number;
};

export const transcriptSummarySchema = z.object({
  id: z.string(),
  agentSessionId: z.string(),
  anchorId: z.string(),
  coveredIds: z.array(z.string()),
  text: z.string(),
  stats: z
    .object({
      modelId: z.string(),
      inputTokens: z.number(),
      outputTokens: z.number(),
      triggeredFromOccupancy: z.number(),
    })
    .nullable(),
  createdAt: z.date(),
});

export type TranscriptSummaryRow = z.infer<typeof transcriptSummarySchema>;

type TranscriptSummaryCoverage = Pick<
  TranscriptSummary,
  "anchorId" | "coveredIds"
>;

export type TranscriptSummaryRuleOptions = {
  allowLeafAnchor?: boolean;
};

export const isTranscriptSummaryUsable = (
  summary: TranscriptSummaryCoverage,
  path: readonly PlatypusUIMessage[],
  { allowLeafAnchor = false }: TranscriptSummaryRuleOptions = {},
): boolean => {
  const anchorIndex = path.findIndex(
    (message) => message.id === summary.anchorId,
  );
  if (anchorIndex < 0) return false;
  const live = path.slice(0, anchorIndex + 1);
  if (
    live.length !== summary.coveredIds.length ||
    !live.every((message, index) => message.id === summary.coveredIds[index])
  ) {
    return false;
  }
  const next = path.at(anchorIndex + 1);
  if (next === undefined) return allowLeafAnchor;
  return (
    next.role === "user" ||
    (next.role === "assistant" && next.metadata?.automatic === true)
  );
};

export type AppliedTranscriptSummary<
  TSummary extends TranscriptSummaryCoverage = TranscriptSummary,
> = {
  summary: TSummary;
  anchorIndex: number;
};

export const selectAppliedTranscriptSummary = <
  TSummary extends TranscriptSummaryCoverage = TranscriptSummary,
>(
  messages: readonly PlatypusUIMessage[],
  summaries: readonly TSummary[] | undefined,
  { allowLeafAnchor = false }: TranscriptSummaryRuleOptions = {},
): AppliedTranscriptSummary<TSummary> | undefined => {
  if (!summaries?.length) return undefined;
  const index = new Map(messages.map((message, i) => [message.id, i]));
  const usable = summaries
    .map((summary) => ({ summary, anchorIndex: index.get(summary.anchorId) }))
    .filter(
      (entry): entry is { summary: TSummary; anchorIndex: number } =>
        entry.anchorIndex !== undefined &&
        isTranscriptSummaryUsable(entry.summary, messages, { allowLeafAnchor }),
    )
    .sort(
      (a, b) =>
        b.anchorIndex - a.anchorIndex ||
        summaries.indexOf(a.summary) - summaries.indexOf(b.summary),
    );
  return usable.at(0);
};
