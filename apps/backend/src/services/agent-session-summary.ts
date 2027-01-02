import {
  convertToModelMessages,
  generateText,
  isToolUIPart,
  type FinishReason,
  type LanguageModel,
  type ModelMessage,
} from "ai";
import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { db } from "../index.ts";
import { agentSessionSummary } from "../db/schema.ts";
import { clearStaleToolResults } from "../runs/tool-result-clearing.ts";
import { LOAD_SKILL_TOOL_NAME } from "../tools/turn-tool-names.ts";
import {
  TRANSCRIPT_SUMMARY_BACKSTOP,
  DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
  TRANSCRIPT_SUMMARY_KEEP_TURNS,
  TRANSCRIPT_SUMMARY_KEEP_TURNS_WITH_SUMMARY,
  TRANSCRIPT_SUMMARY_MAX_OUTPUT_TOKENS,
  TRANSCRIPT_SUMMARY_TRIGGER,
  TOOL_CLEARING_BATCH,
  contextTextSize,
  fallbackContextBudgetChars,
  isTranscriptSummaryUsable,
  nextTurnOccupancy,
  selectAppliedTranscriptSummary,
  type ContextOccupancyReading,
} from "@platypus/schemas";
import type { PlatypusUIMessage } from "../types.ts";
import { logger } from "../logger.ts";
import { isContextOverflowError } from "./context-overflow.ts";
import { capContextText } from "./context-text.ts";
import { resolveScoped } from "./scoped-resource.ts";
import { capModelToolResults } from "./tool-result.ts";
import {
  thinkingOffCallSettings,
  type ReasoningCallSettings,
} from "./reasoning.ts";
import {
  resolveGenerationPlan,
  type GenerationSource,
} from "../runs/agent-plan.ts";
import { DeadlineExceededError, withDeadline } from "../utils/abort-race.ts";
import { splitStoredMessage } from "./agent-session-message-pieces.ts";
import { backendBaseUrl } from "../base-urls.ts";
import { inlineFileUrls } from "../storage/utils.ts";
import { normalizeFileParts } from "./file-gate.ts";
import { passthroughFileTypesForModel } from "./model-capability.ts";
import { convertDataPart } from "../sandbox/upload-note.ts";
import {
  isSteeringMessagePart,
  isSteeringSandboxUploadNotePart,
} from "./steering-message-parts.ts";

export type AgentSessionSummaryRow = typeof agentSessionSummary.$inferSelect;

// why: structural, not imported; turn-execution.ts imports this module
type TranscriptSummaryQueries = {
  getAgent(
    id: string,
    orgId: string,
    workspaceId: string,
  ): Promise<AgentRow | null>;
  getProvider(
    id: string,
    orgId: string,
    workspaceId: string,
  ): Promise<ProviderRow | null>;
};

import type { ProviderRow } from "./provider-write.ts";

const drizzleTranscriptSummaryQueries: TranscriptSummaryQueries = {
  async getAgent(id, orgId, workspaceId) {
    return (
      (await resolveScoped(db, "agent", id, { orgId, workspaceId }))?.row ??
      null
    );
  },
  async getProvider(id, orgId, workspaceId) {
    return (
      (await resolveScoped(db, "provider", id, { orgId, workspaceId }))?.row ??
      null
    );
  },
};

type AgentRow = {
  providerId: string;
  modelId: string;
  maxSteps?: number | null;
  temperature?: number | null;
  topP?: number | null;
  topK?: number | null;
  seed?: number | null;
  presencePenalty?: number | null;
  frequencyPenalty?: number | null;
  reasoningThinking?: boolean | null;
};

export const loadAgentSessionSummaries = async (
  agentSessionId: string,
): Promise<AgentSessionSummaryRow[]> =>
  db
    .select()
    .from(agentSessionSummary)
    .where(eq(agentSessionSummary.agentSessionId, agentSessionId))
    .orderBy(desc(agentSessionSummary.createdAt))
    .limit(50);

export const SUMMARY_PART_LABEL = "[Summary of the earlier conversation]";

type SummaryCoverage = Pick<AgentSessionSummaryRow, "anchorId" | "coveredIds">;

const intactAnchorIndex = (
  summary: SummaryCoverage,
  path: PlatypusUIMessage[],
): number | undefined => {
  const anchorIndex = path.findIndex(
    (message) => message.id === summary.anchorId,
  );
  if (anchorIndex < 0) return undefined;
  const live = path.slice(0, anchorIndex + 1).map((message) => message.id);
  return sameIds(live, summary.coveredIds) ? anchorIndex : undefined;
};

export const isSummaryUsable = (
  summary: SummaryCoverage,
  path: PlatypusUIMessage[],
  allowLeafAnchor = false,
): boolean => isTranscriptSummaryUsable(summary, path, { allowLeafAnchor });

const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);

const depthOf = (index: ReadonlyMap<string, number>, id: string): number =>
  index.get(id) ?? -1;

type LoadSkillUIPart = Extract<
  PlatypusUIMessage["parts"][number],
  { type: `tool-${typeof LOAD_SKILL_TOOL_NAME}` }
>;

const summarisedSkillLoads = (
  messages: PlatypusUIMessage[],
): Map<string, LoadSkillUIPart> => {
  const loads = new Map<string, LoadSkillUIPart>();
  for (const message of messages) {
    for (const part of message.parts) {
      if (
        !isToolUIPart(part) ||
        part.type !== `tool-${LOAD_SKILL_TOOL_NAME}` ||
        part.state !== "output-available"
      )
        continue;
      const { input, output }: { input: unknown; output: unknown } = part;
      if (
        typeof input !== "object" ||
        input === null ||
        !("name" in input) ||
        typeof input.name !== "string"
      )
        continue;
      const hasBody =
        typeof output === "string" ||
        (typeof output === "object" &&
          output !== null &&
          "body" in output &&
          typeof output.body === "string");
      if (!hasBody) continue;
      loads.delete(input.name);
      loads.set(input.name, part);
    }
  }
  return loads;
};

const summaryText = (text: string, textBudgetChars: number): string =>
  `${SUMMARY_PART_LABEL}\n${capContextText(text, textBudgetChars, "transcript summary")}`;

const withSummary = (
  firstKept: PlatypusUIMessage,
  summaryTextValue: string,
  textBudgetChars: number,
): PlatypusUIMessage => ({
  ...firstKept,
  parts: [
    {
      type: "text",
      text: summaryText(summaryTextValue, textBudgetChars),
    },
    ...firstKept.parts,
  ],
});

export const applyTranscriptSummary = (
  path: PlatypusUIMessage[],
  summaries: readonly AgentSessionSummaryRow[],
  textBudgetChars = DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
  { allowLeafAnchor = false }: { allowLeafAnchor?: boolean } = {},
): {
  messages: PlatypusUIMessage[];
  summary: AgentSessionSummaryRow | undefined;
} => {
  const applied = selectAppliedTranscriptSummary(path, summaries, {
    allowLeafAnchor,
  });
  if (!applied) return { messages: path, summary: undefined };

  const { summary, anchorIndex } = applied;
  const covered = path.slice(0, anchorIndex + 1);
  const kept = path.slice(anchorIndex + 1);
  const alreadyLoaded = summarisedSkillLoads(kept);
  const replayedSkills = [...summarisedSkillLoads(covered)]
    .filter(([name]) => !alreadyLoaded.has(name))
    .map(([, part]) => part);
  const firstKept = kept[0];
  if (firstKept?.role === "user") {
    // why: replay as tool parts so the same result clearing applies after compaction, without placing two assistant messages in a row
    const [, secondKept, ...restKept] = kept;
    const tail: PlatypusUIMessage[] =
      replayedSkills.length === 0
        ? kept.slice(1)
        : secondKept?.role === "assistant"
          ? [
              {
                ...secondKept,
                parts: [...replayedSkills, ...secondKept.parts],
              },
              ...restKept,
            ]
          : [
              {
                id: `${summary.id}-skills`,
                role: "assistant",
                parts: replayedSkills,
              },
              ...kept.slice(1),
            ];

    return {
      messages: [
        withSummary(firstKept, summary.text, textBudgetChars),
        ...tail,
      ],
      summary,
    };
  }

  // why: a summary is not the Agent's own words, so it starts the model input as a User-role message
  const summaryMessage: PlatypusUIMessage = {
    id: `${summary.id}-summary`,
    role: "user",
    parts: [{ type: "text", text: summaryText(summary.text, textBudgetChars) }],
  };
  if (firstKept === undefined) {
    return {
      messages: [
        summaryMessage,
        ...(replayedSkills.length > 0
          ? [
              {
                id: `${summary.id}-skills`,
                role: "assistant" as const,
                parts: replayedSkills,
              },
            ]
          : []),
      ],
      summary,
    };
  }
  if (firstKept.role === "assistant" && replayedSkills.length > 0) {
    return {
      messages: [
        summaryMessage,
        {
          ...firstKept,
          parts: [...replayedSkills, ...firstKept.parts],
        },
        ...kept.slice(1),
      ],
      summary,
    };
  }
  return { messages: [summaryMessage, ...kept], summary };
};

export const lastOccupancyReading = (
  messages: PlatypusUIMessage[],
): { reading: ContextOccupancyReading; summaryId?: string } | undefined => {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    // why: null marks an erased reading; stop there, never read an older one past it
    const message = messages[i];
    if (message === undefined) continue;
    const reading = message.metadata?.contextOccupancy;
    if (reading === undefined) continue;
    if (reading === null) return undefined;
    return { reading, summaryId: message.metadata?.summaryId };
  }
  return undefined;
};

export const projectedOccupancyOf = (
  messages: PlatypusUIMessage[],
): { projected: number; summaryId?: string } | undefined => {
  const last = lastOccupancyReading(messages);
  if (!last) return undefined;
  const projected = nextTurnOccupancy(last.reading);
  if (projected === undefined) return undefined;
  return { projected, summaryId: last.summaryId };
};

export const transcriptSummaryDueAfterTurn = (
  projectedOccupancy: number | undefined,
  contextWindow: number | undefined,
): boolean =>
  contextWindow !== undefined &&
  projectedOccupancy !== undefined &&
  contextWindow > 0 &&
  projectedOccupancy / contextWindow >= TRANSCRIPT_SUMMARY_TRIGGER;

const overflowedReply = (
  path: PlatypusUIMessage[],
): { summaryId?: string } | undefined => {
  const metadata = path.findLast(
    (message) => message.role === "assistant",
  )?.metadata;
  return metadata?.contextOverflow === true
    ? { summaryId: metadata.summaryId }
    : undefined;
};

export const transcriptSummaryBackstopDue = (args: {
  projectedOccupancy: number | undefined;
  contextWindow: number | undefined;
  usableSummary: AgentSessionSummaryRow | undefined;
  readingSummaryId: string | undefined;
  summaries: readonly AgentSessionSummaryRow[];
  path: PlatypusUIMessage[];
  allowLeafAnchor?: boolean;
}): boolean => {
  const {
    projectedOccupancy,
    contextWindow,
    usableSummary,
    readingSummaryId,
    summaries,
    path,
    allowLeafAnchor = false,
  } = args;
  const stale =
    readingSummaryId !== undefined &&
    !summaries.some(
      (summary) =>
        summary.id === readingSummaryId &&
        isSummaryUsable(summary, path, allowLeafAnchor),
    );
  const overflowed = overflowedReply(path);
  const overflowDue =
    overflowed !== undefined && usableSummary?.id === overflowed.summaryId;
  const overTheWall =
    contextWindow !== undefined &&
    projectedOccupancy !== undefined &&
    contextWindow > 0 &&
    projectedOccupancy / contextWindow >= TRANSCRIPT_SUMMARY_BACKSTOP &&
    usableSummary === undefined;
  return stale || overflowDue || overTheWall;
};

export const transcriptSummaryKeptTurns = (
  readingSummaryId: string | undefined,
): number =>
  readingSummaryId === undefined
    ? TRANSCRIPT_SUMMARY_KEEP_TURNS
    : TRANSCRIPT_SUMMARY_KEEP_TURNS_WITH_SUMMARY;

const turnEndIndexes = (path: PlatypusUIMessage[]): number[] =>
  path
    .map((message, i) => {
      const next = path[i + 1];
      return message.role === "assistant" &&
        (i === path.length - 1 ||
          next?.role === "user" ||
          (next?.role === "assistant" && next.metadata?.automatic === true))
        ? i
        : null;
    })
    .filter((i): i is number => i !== null);

export const summaryAnchorIndex = (
  path: PlatypusUIMessage[],
  keptTurns: number,
): number | undefined => turnEndIndexes(path).at(-(keptTurns + 1));

const deepestPriorSummary = (
  path: PlatypusUIMessage[],
  summaries: readonly AgentSessionSummaryRow[],
  anchorIndex: number,
): AgentSessionSummaryRow | undefined => {
  const index = new Map(path.map((message, i) => [message.id, i]));
  const onPath = summaries
    .filter((summary) => {
      // why: a summary that covers a deleted message would carry its text into the next one
      const existing = intactAnchorIndex(summary, path);
      return existing !== undefined && existing < anchorIndex;
    })
    .sort(
      (a, b) =>
        depthOf(index, b.anchorId) - depthOf(index, a.anchorId) ||
        summaries.indexOf(a) - summaries.indexOf(b),
    );
  return onPath[0];
};

const incrementalInput = (
  previousSummary: AgentSessionSummaryRow | undefined,
  path: PlatypusUIMessage[],
  newAnchorIndex: number,
): { priorText?: string; messages: PlatypusUIMessage[] } => {
  const previousIndex = previousSummary
    ? path.findIndex((message) => message.id === previousSummary.anchorId)
    : -1;
  const start = previousIndex >= 0 ? previousIndex + 1 : 0;
  return {
    ...(previousSummary ? { priorText: previousSummary.text } : {}),
    messages: path.slice(start, newAnchorIndex + 1),
  };
};

const TRANSCRIPT_SUMMARY_PROMPT = (steering?: string) =>
  `You are writing the handoff summary of the earlier part of a conversation. A model that continues the conversation reads your summary instead of those messages, so anything you leave out is lost for good.

If the input begins with "[Summary so far]", that is the summary of the part before it. Merge it into your new summary. The newer messages take precedence: update or remove an item they resolved, superseded or made stale. Never drop something only because it came from the earlier summary. A carried-in user request that is fully answered — as the earlier summary records it, or as the newer messages answer it — is the one exception: "## User requests" says what to keep and when to drop it.

Search results and pages that were read may appear only as cleared placeholders. Rely on what the assistant's replies concluded from them, and never present a result you cannot see as fact.

The final message, which asks you to write the summary, is the instruction for this task, not part of the conversation. Leave it out of every section.

Before you write, go through the conversation in order and note every user request, every answer that produced something, every tool finding and every decision. Do not include these notes in the summary.

Then write the summary under exactly these headings, in this order, starting directly with the first heading. Write "None." under a heading that has nothing to report.

## Intent
One paragraph: what the user is trying to achieve overall and why, including who they are or which organisation they represent where that was established.

## User requests
**Standing instructions.** A short, deduplicated list of the durable instructions, constraints and preferences that user requests set, whether they came from the earlier summary or from this conversation — language, format, audience, deadlines, "not X but Y". When a newer message supersedes or contradicts one, update it or remove it; never list both.

**Open requests.** A request carried in from the earlier summary that is not fully answered stays word for word, in its original language, shortened only by the about-300-character rule below. A request that is fully answered — whether the earlier summary records it as answered or the newer messages answer it — is dropped: its standing instructions are in the list above, and it is not quoted again.

**This pass's user messages.** Count the user messages in the conversation itself, leaving out the "[Summary so far]" message and the final message that asks for this summary; each one gets its own bullet, short follow-ups included. Copy each of them verbatim, in its original language, in order, one bullet each. Shorten only a message longer than about 300 characters, keeping every instruction, constraint, preference and correction (language, format, audience, deadlines, "not X but Y"). There must be exactly one bullet per message you counted, and each of those bullets ends with whether it was fully answered. A request answered in this pass is dropped on the next pass, once the instructions it set are listed under Standing instructions; a request that is not fully answered moves to Open requests and stays word for word.

## Key facts and decisions
The facts established and the decisions made that later answers depend on, with exact values: names, numbers, dates, versions, ids, URLs. Never write "a value was set" or "several options were discussed". When the conversation states a date, number or name more than once with different values, give both and say they disagree instead of picking one.

## Deliverables
Each substantial thing the assistant produced (a guide, plan, policy, document, file, code, table): its title, language, format and audience, and its essential content: its main sections and the concrete recommendations, figures and dates in it, in enough detail that the continuing model could extend or reproduce it without asking the user again. "A plan was written" is not enough.

## Sources and tool findings
The tools used and what they found that still matters: sources consulted (with URLs where given), the key finding from each, and the sources or tool calls that failed or returned nothing.
List every file the user attached or uploaded to the Sandbox, by name (and path for a Sandbox upload), with the details from it that later answers depend on.

## Corrections and dead ends
Mistakes found and fixed, approaches tried and dropped, and anything the user corrected or rejected, so it is not repeated.

## Open questions and things left to solve
Unanswered questions, requests the user made that were not fully delivered, unfinished work, pending decisions or approvals, and anything the assistant offered or promised to do later. Do not add suggestions of your own.

## Current state
What was being worked on where this part of the conversation ends, and whether the last user request was fully answered. Keep three things apart: what was done in the conversation, what was only proposed or planned, and what the user said already exists on their side. Only the assistant's own work (documents written, research performed) counts as done. Every step inside a plan, roadmap, policy or template the assistant wrote is planned, not done, even when it has a date in the past: never describe it as underway or finished unless the user said so.

Keep the headings exactly as written above, in English, whatever language the conversation is in. Write the text under them in the language the conversation is mostly written in, but quote user messages in their original language. The summary must stand alone: never refer to "the conversation above" or "earlier messages".

Length: keep specifics rather than brevity, in dense bullet points rather than prose. Scale it to what the conversation holds: a short exchange needs a line or two per heading; a long conversation with substantial deliverables can need 1,500–2,500 words. Do not pad.
${steering !== undefined ? `The requester's instruction for this summary, which takes precedence over the length guidance above: ${steering}` : ""}`;

// why: a trailing assistant message is continued, not answered; end on a user turn
export const TRANSCRIPT_SUMMARY_REQUEST =
  "Write the summary now, following the instructions you were given.";

export type TranscriptSummaryModel = {
  model: LanguageModel;
  modelId: string;
  passthroughFileTypes: string[];
  outputCeiling?: number;
  textBudgetChars?: number;
  reasoningSettings?: ReasoningCallSettings;
};

const TRANSCRIPT_SUMMARY_MAX_CALLS = 12;

export type TranscriptSummaryPassInput = {
  agentSessionId: string;
  orgId: string;
  workspaceId: string;
  model: TranscriptSummaryModel;
  path: PlatypusUIMessage[];
  triggeredFromOccupancy: number;
  previousSummary: AgentSessionSummaryRow | undefined;
  readingSummaryId: string | undefined;
  readOnlyToolNames?: ReadonlySet<string>;
  signal?: AbortSignal;
  instruction?: string;
  keptTurns?: number;
};

export const takeTranscriptSummary = async (
  input: TranscriptSummaryPassInput,
): Promise<AgentSessionSummaryRow | undefined> => {
  const {
    agentSessionId,
    orgId,
    workspaceId,
    model,
    path,
    triggeredFromOccupancy,
    previousSummary,
    readingSummaryId,
    readOnlyToolNames,
    signal,
    instruction,
    keptTurns = transcriptSummaryKeptTurns(readingSummaryId),
  } = input;

  const turnEnds = turnEndIndexes(path);
  const target = turnEnds.length - 1 - keptTurns;
  if (target < 0) return undefined;

  type SummaryInput = {
    anchorIndex: number;
    priorText?: string;
    modelMessages: ModelMessage[];
  };

  const anchorInput = async (
    prior: AgentSessionSummaryRow | undefined,
    index: number,
  ): Promise<SummaryInput> => {
    const { priorText, messages } = incrementalInput(prior, path, index);
    return {
      anchorIndex: index,
      ...(priorText !== undefined ? { priorText } : {}),
      modelMessages: await clearedModelMessages(
        messages,
        { orgId, workspaceId, agentSessionId },
        model,
        readOnlyToolNames,
      ),
    };
  };

  const outputCap = (entry: TranscriptSummaryModel): number =>
    Math.min(
      TRANSCRIPT_SUMMARY_MAX_OUTPUT_TOKENS,
      entry.outputCeiling ?? Infinity,
    );

  const attempt = async (
    entry: TranscriptSummaryModel,
    input: SummaryInput,
  ): Promise<
    | { kind: "row"; row: AgentSessionSummaryRow }
    | { kind: "unusable"; finishReason: FinishReason }
    | { kind: "error"; error: unknown }
    | { kind: "storage-error" }
  > => {
    try {
      const textBudgetChars =
        entry.textBudgetChars ?? DEFAULT_MAX_EXTRACTED_TEXT_CHARS;
      const result = await generateText({
        model: entry.model,
        instructions: TRANSCRIPT_SUMMARY_PROMPT(instruction),
        messages: [
          ...(input.priorText !== undefined
            ? [
                {
                  role: "user" as const,
                  content: `[Summary so far]\n${capContextText(input.priorText, textBudgetChars, "previous transcript summary")}`,
                },
              ]
            : []),
          ...(await capModelToolResults(input.modelMessages, textBudgetChars)),
          { role: "user" as const, content: TRANSCRIPT_SUMMARY_REQUEST },
        ],
        ...entry.reasoningSettings,
        maxOutputTokens: outputCap(entry),
        abortSignal: signal,
      });

      if (result.finishReason === "length" || result.text.trim() === "") {
        return { kind: "unusable", finishReason: result.finishReason };
      }

      const anchor = path[input.anchorIndex];
      if (anchor === undefined) {
        return {
          kind: "error",
          error: new Error("The summary anchor is no longer on the path"),
        };
      }
      const anchorId = anchor.id;
      const row: AgentSessionSummaryRow = {
        id: defaultSummaryId(),
        agentSessionId,
        anchorId,
        coveredIds: path
          .slice(0, input.anchorIndex + 1)
          .map((message) => message.id),
        text: result.text,
        stats: {
          modelId: entry.modelId,
          inputTokens: result.usage.inputTokens ?? 0,
          outputTokens: result.usage.outputTokens ?? 0,
          triggeredFromOccupancy,
        },
        createdAt: new Date(),
      };
      try {
        await db.insert(agentSessionSummary).values(row);
      } catch (error) {
        logger.error(
          { error, agentSessionId },
          "Error storing a transcript summary",
        );
        return { kind: "storage-error" };
      }
      logger.info(
        {
          agentSessionId,
          anchorId,
          modelId: entry.modelId,
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          trigger: triggeredFromOccupancy,
        },
        "Transcript summary taken",
      );
      return { kind: "row", row };
    } catch (error) {
      return { kind: "error", error };
    }
  };

  let prior = previousSummary;
  const priorIndex = path.findIndex(
    (message) => message.id === prior?.anchorId,
  );
  let done = turnEnds.findLastIndex((end) => end <= priorIndex);
  let end = target;
  let folding = false;
  let folded: AgentSessionSummaryRow | undefined;

  for (let call = 0; call < TRANSCRIPT_SUMMARY_MAX_CALLS; call += 1) {
    const anchorIndex = turnEnds[end];
    if (anchorIndex === undefined) return folded;
    const outcome = await attempt(model, await anchorInput(prior, anchorIndex));
    if (outcome.kind === "row") {
      if (!folding || end === target) return outcome.row;
      const width = end - done;
      folded = outcome.row;
      prior = outcome.row;
      done = end;
      end = Math.min(target, end + width);
      continue;
    }
    if (outcome.kind === "unusable") {
      logger.warn(
        { agentSessionId, finishReason: outcome.finishReason },
        "Transcript summary came back blank or cut off; proceeding without one",
      );
      return folded;
    }
    if (outcome.kind === "storage-error") return folded;
    if (isContextOverflowError(outcome.error)) {
      // why: one turn less is usually enough; past that the range spans several windows and is folded in pieces
      folding = folding || end < target;
      const earlier = folding ? done + Math.floor((end - done) / 2) : end - 1;
      if (earlier > done) {
        end = earlier;
        logger.warn(
          { agentSessionId, error: outcome.error },
          "Transcript summary call overflowed; retrying with an earlier anchor",
        );
        continue;
      }
    }
    logger.warn(
      { agentSessionId, error: outcome.error },
      "Transcript summary failed; proceeding without one",
    );
    return folded;
  }
  return folded;
};

const defaultSummaryId = (): string => `sum_${randomUUID()}`;

const restoreSteeringUploadParts = (
  parts: readonly unknown[],
): PlatypusUIMessage["parts"] =>
  parts.map((part) => {
    if (isSteeringMessagePart(part)) {
      return {
        ...part,
        parts: restoreSteeringUploadParts(part.parts),
      };
    }
    if (isSteeringSandboxUploadNotePart(part)) {
      return { type: "data-sandbox-upload", data: part.sandboxUpload };
    }
    return part;
  }) as PlatypusUIMessage["parts"];

const withSpeakerPieces = (
  messages: PlatypusUIMessage[],
): PlatypusUIMessage[] =>
  messages.flatMap((message) => {
    const parts = Array.isArray(message.parts)
      ? restoreSteeringUploadParts(message.parts)
      : message.parts;
    return splitStoredMessage({ ...message, parts }).map((piece) => ({
      id: message.id,
      role: piece.speaker,
      parts: piece.parts,
    }));
  });

const clearedModelMessages = async (
  messages: PlatypusUIMessage[],
  scope: { orgId: string; workspaceId: string; agentSessionId: string },
  model: TranscriptSummaryModel,
  readOnlyToolNames?: ReadonlySet<string>,
): Promise<ModelMessage[]> => {
  const inlined = await inlineFileUrls(messages, backendBaseUrl(), scope);
  const { messages: normalized } = await normalizeFileParts(
    inlined,
    model.passthroughFileTypes,
    {
      maxExtractedTextChars:
        model.textBudgetChars ?? DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
    },
  );
  return clearStaleToolResults(
    await convertToModelMessages(withSpeakerPieces(normalized), {
      ignoreIncompleteToolCalls: true,
      convertDataPart,
    }),
    { keepRecent: 0, batchSize: TOOL_CLEARING_BATCH },
    (toolName) => readOnlyToolNames?.has(toolName) ?? false,
  );
};

export type SummariserSource = { agentId: string };

const resolveSummariserModel = async (
  source: SummariserSource,
  orgId: string,
  workspaceId: string,
  sessionId: string,
  queries: TranscriptSummaryQueries,
): Promise<TranscriptSummaryModel> => {
  const agent = await mustGetAgent(source.agentId, orgId, workspaceId, queries);
  const generation: GenerationSource = { agent };
  const { plan, provider, resolvedModelId } = await resolveGenerationPlan(
    generation,
    { orgId, workspaceId, sessionId },
    queries,
  );
  const reasoningSettings = thinkingOffCallSettings(
    provider,
    resolvedModelId,
    agent,
  );
  return {
    model: plan.model,
    modelId: resolvedModelId,
    passthroughFileTypes: passthroughFileTypesForModel(
      provider,
      resolvedModelId,
    ),
    textBudgetChars: plan.textBudgetChars,
    ...(plan.maxOutputTokens !== undefined
      ? { outputCeiling: plan.maxOutputTokens }
      : {}),
    ...(Object.keys(reasoningSettings).length > 0 ? { reasoningSettings } : {}),
  };
};

const mustGetAgent = async (
  agentId: string,
  orgId: string,
  workspaceId: string,
  queries: Pick<TranscriptSummaryQueries, "getAgent">,
): Promise<AgentRow> => {
  const agent = await queries.getAgent(agentId, orgId, workspaceId);
  if (!agent) {
    throw new Error(
      `Agent '${agentId}' no longer resolves; cannot summarise this Session`,
    );
  }
  return agent;
};

// why: a summary call is bounded even when the provider never responds, so a hung Session cannot pin its summary slot
export const TRANSCRIPT_SUMMARY_TIMEOUT_MS = 3 * 60_000;

const inFlightSummaries = new Map<
  string,
  Promise<AgentSessionSummaryRow | undefined>
>();

export const registerTranscriptSummary = (
  agentSessionId: string,
  start: (signal: AbortSignal) => Promise<AgentSessionSummaryRow | undefined>,
): Promise<AgentSessionSummaryRow | undefined> => {
  const existing = inFlightSummaries.get(agentSessionId);
  if (existing) return existing;

  const pass = Promise.withResolvers<AgentSessionSummaryRow | undefined>();
  // why: registered before start runs, so a caller reached from start's synchronous part joins this pass instead of starting a second one
  inFlightSummaries.set(agentSessionId, pass.promise);

  // why: the shared deadline aborts a hung provider call; a timeout resolves undefined and the finally evicts the entry so a later pass starts fresh
  const bounded = withDeadline(
    (signal) => start(signal),
    TRANSCRIPT_SUMMARY_TIMEOUT_MS,
  ).catch((error: unknown) => {
    if (error instanceof DeadlineExceededError) {
      logger.warn(
        { agentSessionId },
        "Transcript summary timed out; evicting its in-flight entry",
      );
      return undefined;
    }
    throw error;
  });
  void bounded
    .finally(() => {
      if (inFlightSummaries.get(agentSessionId) === pass.promise) {
        inFlightSummaries.delete(agentSessionId);
      }
    })
    .then(
      (value) => pass.resolve(value),
      (error: unknown) => pass.reject(error),
    );

  return pass.promise;
};

const takeFromReading = (args: {
  agentSessionId: string;
  orgId: string;
  workspaceId: string;
  model: TranscriptSummaryModel;
  path: PlatypusUIMessage[];
  summaries: readonly AgentSessionSummaryRow[];
  triggeredFromOccupancy: number | undefined;
  readingSummaryId: string | undefined;
  readOnlyToolNames?: ReadonlySet<string>;
  signal?: AbortSignal;
}): Promise<AgentSessionSummaryRow | undefined> => {
  const anchorIndex = summaryAnchorIndex(
    args.path,
    transcriptSummaryKeptTurns(args.readingSummaryId),
  );
  return takeTranscriptSummary({
    agentSessionId: args.agentSessionId,
    orgId: args.orgId,
    workspaceId: args.workspaceId,
    model: args.model,
    path: args.path,
    triggeredFromOccupancy: args.triggeredFromOccupancy ?? 0,
    previousSummary: deepestPriorSummary(
      args.path,
      args.summaries,
      anchorIndex ?? 0,
    ),
    readingSummaryId: args.readingSummaryId,
    readOnlyToolNames: args.readOnlyToolNames,
    signal: args.signal,
  });
};

export const beforeTurn = async (args: {
  agentSessionId?: string;
  orgId: string;
  workspaceId: string;
  path: PlatypusUIMessage[];
  summaries: AgentSessionSummaryRow[];
  contextWindow?: number;
  textBudgetChars?: number;
  model: LanguageModel;
  modelId: string;
  passthroughFileTypes: string[];
  outputCeiling?: number;
  reasoningSettings?: ReasoningCallSettings;
  readOnlyToolNames?: ReadonlySet<string>;
  signal?: AbortSignal;
  allowLeafSummary?: boolean;
}): Promise<{
  messages: PlatypusUIMessage[];
  summaryId?: string;
  backstopEngaged: boolean;
}> => {
  const {
    agentSessionId,
    orgId,
    workspaceId,
    path,
    contextWindow,
    textBudgetChars = DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
    model,
    modelId,
    passthroughFileTypes,
    outputCeiling,
    reasoningSettings,
    readOnlyToolNames,
    signal,
    allowLeafSummary = false,
  } = args;
  let summaries = args.summaries;
  let summaryRead = applyTranscriptSummary(path, summaries, textBudgetChars, {
    allowLeafAnchor: allowLeafSummary,
  });
  const reading = projectedOccupancyOf(path);
  let backstopEngaged = false;

  if (
    agentSessionId !== undefined &&
    transcriptSummaryBackstopDue({
      projectedOccupancy:
        contextWindow === undefined
          ? contextTextSize(summaryRead.messages)
          : reading?.projected,
      contextWindow:
        contextWindow ?? fallbackContextBudgetChars(textBudgetChars),
      usableSummary: summaryRead.summary,
      readingSummaryId: reading?.summaryId,
      summaries,
      path,
      allowLeafAnchor: allowLeafSummary,
    })
  ) {
    const summaryModel: TranscriptSummaryModel = {
      model,
      modelId,
      passthroughFileTypes,
      textBudgetChars,
      ...(outputCeiling !== undefined ? { outputCeiling } : {}),
      ...(reasoningSettings !== undefined ? { reasoningSettings } : {}),
    };
    const summary = await registerTranscriptSummary(
      agentSessionId,
      async (summarySignal) => {
        return takeFromReading({
          agentSessionId,
          orgId,
          workspaceId,
          model: summaryModel,
          path,
          summaries,
          triggeredFromOccupancy: reading?.projected,
          readingSummaryId: reading?.summaryId,
          readOnlyToolNames,
          signal: signal
            ? AbortSignal.any([signal, summarySignal])
            : summarySignal,
        });
      },
    );
    if (summary !== undefined) {
      summaries = await loadAgentSessionSummaries(agentSessionId);
      summaryRead = applyTranscriptSummary(path, summaries, textBudgetChars, {
        allowLeafAnchor: allowLeafSummary,
      });
      backstopEngaged = summaryRead.summary !== undefined;
    }
  }

  return {
    messages: summaryRead.messages,
    ...(summaryRead.summary ? { summaryId: summaryRead.summary.id } : {}),
    backstopEngaged,
  };
};

export const afterTurn = (args: {
  agentSessionId: string;
  orgId: string;
  workspaceId: string;
  path: PlatypusUIMessage[];
  contextWindow?: number;
  textBudgetChars?: number;
  source: SummariserSource;
  readOnlyToolNames?: ReadonlySet<string>;
}): void => {
  const {
    agentSessionId,
    orgId,
    workspaceId,
    path,
    contextWindow,
    textBudgetChars = DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
    source,
    readOnlyToolNames,
  } = args;
  const reading = projectedOccupancyOf(path);
  const overflowed = overflowedReply(path);
  const overFallbackBudget =
    contextWindow === undefined &&
    contextTextSize(path) >=
      fallbackContextBudgetChars(textBudgetChars) * TRANSCRIPT_SUMMARY_TRIGGER;
  if (
    !overflowed &&
    !overFallbackBudget &&
    !transcriptSummaryDueAfterTurn(reading?.projected, contextWindow)
  ) {
    return;
  }
  const readingSummaryId = overflowed
    ? overflowed.summaryId
    : reading?.summaryId;

  void registerTranscriptSummary(agentSessionId, async (summarySignal) => {
    const summaries = await loadAgentSessionSummaries(agentSessionId);
    const current = overFallbackBudget
      ? applyTranscriptSummary(path, summaries, textBudgetChars)
      : undefined;
    if (
      current &&
      contextTextSize(current.messages) <
        fallbackContextBudgetChars(textBudgetChars) * TRANSCRIPT_SUMMARY_TRIGGER
    ) {
      return undefined;
    }
    const model = await resolveSummariserModel(
      source,
      orgId,
      workspaceId,
      agentSessionId,
      drizzleTranscriptSummaryQueries,
    );
    return takeFromReading({
      agentSessionId,
      orgId,
      workspaceId,
      model,
      path,
      summaries,
      triggeredFromOccupancy: reading?.projected,
      readingSummaryId: current?.summary?.id ?? readingSummaryId,
      readOnlyToolNames,
      signal: summarySignal,
    });
  }).catch((error) => {
    logger.error(
      { error, agentSessionId },
      "After-turn transcript summary failed; the next turn's finish retries",
    );
  });
};

export const compactTranscript = async (args: {
  agentSessionId: string;
  orgId: string;
  workspaceId: string;
  source: SummariserSource;
  path: PlatypusUIMessage[];
  instruction?: string;
}): Promise<AgentSessionSummaryRow | undefined> => {
  const { agentSessionId, orgId, workspaceId, source, path, instruction } =
    args;
  const anchorIndex = summaryAnchorIndex(path, 0);
  if (anchorIndex === undefined) return undefined;

  // why: an in-flight after-turn pass lacks the instruction and keeps a tail; await, not join
  const claim = { ours: false };
  const start = async (summarySignal: AbortSignal) => {
    claim.ours = true;
    const model = await resolveSummariserModel(
      source,
      orgId,
      workspaceId,
      agentSessionId,
      drizzleTranscriptSummaryQueries,
    );
    return takeTranscriptSummary({
      agentSessionId,
      orgId,
      workspaceId,
      model,
      path,
      triggeredFromOccupancy: projectedOccupancyOf(path)?.projected ?? 0,
      previousSummary: deepestPriorSummary(
        path,
        await loadAgentSessionSummaries(agentSessionId),
        anchorIndex,
      ),
      readingSummaryId: undefined,
      instruction,
      keptTurns: 0,
      signal: summarySignal,
    });
  };
  // why: start runs synchronously to its first await, so claim is settled on return
  const first = registerTranscriptSummary(agentSessionId, start);
  if (claim.ours) return first;
  await first.catch(() => undefined);
  return registerTranscriptSummary(agentSessionId, start);
};
