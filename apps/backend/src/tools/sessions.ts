import { tool } from "ai";
import { z } from "zod";
import { and, desc, eq, gte, isNull, notInArray, or, sql } from "drizzle-orm";
import {
  AGENT_SESSION_TRANSCRIPT_PAGE_MAX_BYTES,
  AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES,
  DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
  agentSessionStatusSchema,
  sliceWhole,
} from "@platypus/schemas";
import { db } from "../index.ts";
import {
  agent as agentTable,
  agentSession as agentSessionTable,
  trigger as triggerTable,
  triggerRun as triggerRunTable,
} from "../db/schema.ts";
import {
  loadActivePathMessages,
  loadActivePathNodes,
} from "../services/agent-session-messages.ts";
import {
  agentSessionLabelForLoaded,
  agentSessionLabelFromLookup,
  loadAgentSessionLabels,
} from "../services/agent-session-label.ts";
import { loadDelegatedBy } from "../services/agent-session-delegated.ts";
import { fenceContextData, maxFittingCount } from "../services/context-text.ts";
import { registerToolResultReshaper } from "../services/tool-result.ts";
import { splitStoredMessage } from "../services/agent-session-message-pieces.ts";
import { getStorage } from "../storage/index.ts";
import {
  agentSessionStorageKeyPrefix,
  isValidStorageKey,
} from "../storage/keys.ts";
import {
  canonicalStorageKeyFromUrl,
  decodeDataUrl,
} from "../storage/file-reference.ts";

const NOT_FOUND = "Session not found";
const OWN_TRANSCRIPT = "A Session cannot read its own Transcript.";
const TRANSCRIPT_BUDGET_ERROR = {
  error: "Transcript budget too small",
};

const attributionSchema = z.object({
  agentName: z.string().optional(),
  delegatedByAgentName: z.string().optional(),
});

type AgentSessionAttribution = z.infer<typeof attributionSchema>;

const agentSessionSummarySchema = z
  .object({
    id: z.string(),
    label: z.string(),
    createdAt: z.date(),
    lastTurnAt: z.date().nullable(),
    triggerId: z.string().optional(),
    triggerRunId: z.string().optional(),
    a2aClientName: z.string().optional(),
  })
  .extend(attributionSchema.shape);

const listSessionsOutputSchema = z.object({
  sessions: z.array(agentSessionSummarySchema),
});

const transcriptHeaderSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    status: agentSessionStatusSchema,
  })
  .extend(attributionSchema.shape);

const transcriptPartSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({
    type: z.literal("tool-call"),
    toolName: z.string(),
    input: z.unknown().optional(),
    output: z.unknown().optional(),
    errorText: z.string().optional(),
  }),
  z.object({
    type: z.literal("file"),
    name: z.string().nullable(),
    mediaType: z.string(),
    size: z.number().int().nonnegative().nullable(),
  }),
]);

const transcriptMessageSchema = z.object({
  role: z.string(),
  createdAt: z.date(),
  parts: z.array(transcriptPartSchema),
});

type TranscriptMessage = z.infer<typeof transcriptMessageSchema>;

const reduceTranscriptMessage = (
  message: TranscriptMessage,
  maxChars: number,
  maxBytes: number,
): TranscriptMessage | undefined => {
  const text = message.parts
    .map((part) => (part.type === "text" ? part.text : JSON.stringify(part)))
    .join("\n\n");
  const preview = (kept: string): TranscriptMessage => ({
    ...message,
    parts: [
      {
        type: "text",
        text: `${fenceContextData(kept)}\n\n[truncated: transcript message]`,
      },
    ],
  });
  const best = maxFittingCount(
    Math.min(maxBytes, maxChars, text.length),
    (chars) => {
      const serialized = JSON.stringify(preview(sliceWhole(text, chars)));
      return (
        serialized.length <= maxChars &&
        Buffer.byteLength(serialized) <= maxBytes
      );
    },
  );
  const kept = sliceWhole(text, best);
  return kept.trim() ? preview(kept) : undefined;
};

const readTranscriptOutputSchema = z.object({
  session: transcriptHeaderSchema,
  messages: z.array(transcriptMessageSchema),
  nextCursor: z.string().nullable(),
});

const reshapeTranscriptPage: Parameters<
  typeof registerToolResultReshaper
>[1] = ({ value, maxChars, capDefault }) => {
  if (value && typeof value === "object" && "nextCursor" in value) {
    // why: a stored page's cursor would skip messages removed by generic truncation
    return "_truncation" in value || JSON.stringify(value).length > maxChars
      ? capDefault(TRANSCRIPT_BUDGET_ERROR)
      : Promise.resolve(value);
  }
  return capDefault(value);
};

registerToolResultReshaper("readTranscript", reshapeTranscriptPage);
registerToolResultReshaper("readPastSession", reshapeTranscriptPage);
registerToolResultReshaper("readDelegatedTask", reshapeTranscriptPage);

const listSessionsInputSchema = z.object({
  agentId: z
    .string()
    .optional()
    .describe("Only Sessions this Agent ran, including delegated tasks it did"),
  triggerId: z
    .string()
    .optional()
    .describe("Only Sessions kept by runs of this Trigger"),
  since: z.iso
    .datetime({ offset: true })
    .optional()
    .describe(
      "Only Sessions whose last turn was at or after this ISO 8601 timestamp (with Z or a UTC offset)",
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Maximum number of Sessions to return (1-100, default 20)"),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe("Number of Sessions to skip, for paging"),
});

export const readTranscriptInputSchema = z.object({
  agentSessionId: z.string().describe("The ID of the Session to read"),
  cursor: z
    .string()
    .optional()
    .describe(
      "The nextCursor from the previous page. Omit to read from the start.",
    ),
});

type Cursor = { agentSessionId: string; afterId: string; afterPiece?: number };

const encodeCursor = (cursor: Cursor): string =>
  Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");

const decodeCursor = (value: string): Cursor | null => {
  try {
    const parsed = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    ) as Partial<Cursor> | null;
    const afterPiece = parsed?.afterPiece;
    return typeof parsed?.agentSessionId === "string" &&
      typeof parsed.afterId === "string" &&
      (afterPiece === undefined ||
        (typeof afterPiece === "number" &&
          Number.isInteger(afterPiece) &&
          afterPiece >= 0))
      ? {
          agentSessionId: parsed.agentSessionId,
          afterId: parsed.afterId,
          ...(afterPiece !== undefined ? { afterPiece } : {}),
        }
      : null;
  } catch {
    return null;
  }
};

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};

const fileSize = async (
  url: unknown,
  agentSessionPrefix: string,
): Promise<number | null> => {
  if (typeof url !== "string") return null;
  const inline = decodeDataUrl(url);
  if (inline) return inline.bytes.length;

  const key = canonicalStorageKeyFromUrl(url);
  if (!key || !isValidStorageKey(key) || !key.startsWith(agentSessionPrefix)) {
    return null;
  }
  // why: a missing file is null; a storage failure must not read as "size unknown"
  const stored = await getStorage()
    .getStream(key)
    .catch((cause: unknown) => {
      throw new Error(
        `File storage failed while sizing "${key}"; check the storage backend, then read the transcript again.`,
        { cause },
      );
    });
  if (!stored) return null;
  stored.stream.destroy();
  return stored.contentLength;
};

const toolNameOf = (type: string, part: Record<string, unknown>): string =>
  type === "dynamic-tool"
    ? typeof part.toolName === "string"
      ? part.toolName
      : "unknown"
    : type.slice("tool-".length);

const transcriptPart = async (
  value: unknown,
  agentSessionPrefix: string,
): Promise<z.infer<typeof transcriptPartSchema> | null> => {
  const part = asRecord(value);
  const type = typeof part.type === "string" ? part.type : "";

  if (type === "text") {
    return {
      type: "text",
      text: typeof part.text === "string" ? part.text : "",
    };
  }
  if (type === "reasoning") return null;

  if (type === "file") {
    return {
      type: "file",
      name: typeof part.filename === "string" ? part.filename : null,
      mediaType:
        typeof part.mediaType === "string"
          ? part.mediaType
          : "application/octet-stream",
      size: await fileSize(part.url, agentSessionPrefix),
    };
  }

  if (type === "dynamic-tool" || type.startsWith("tool-")) {
    return {
      type: "tool-call",
      toolName: toolNameOf(type, part),
      ...(part.input === undefined ? {} : { input: part.input }),
      ...(part.output === undefined ? {} : { output: part.output }),
      ...(typeof part.errorText === "string"
        ? { errorText: part.errorText }
        : {}),
    };
  }

  return null;
};

const attributionOf = (row: {
  agentName: string | null;
}): AgentSessionAttribution =>
  row.agentName ? { agentName: row.agentName } : {};

export type TranscriptReadAccess =
  | { kind: "transcript" }
  | { kind: "past"; agentId: string }
  | { kind: "delegated"; agentId: string };

// why: a delegated task's Tools carry its own Session id, so both it and the Session that delegated it stay hidden
const hiddenSessionIds = async (sessionId: string): Promise<string[]> => {
  const ids = new Set([sessionId]);
  const [row] = await db
    .select({ parentAgentSessionId: agentSessionTable.parentAgentSessionId })
    .from(agentSessionTable)
    .where(eq(agentSessionTable.id, sessionId))
    .limit(1);
  if (row?.parentAgentSessionId) ids.add(row.parentAgentSessionId);
  return [...ids];
};

export type ReadSessionTranscriptArgs = {
  orgId: string;
  workspaceId: string;
  sessionId: string;
  agentSessionId: string;
  cursor?: string;
  textBudgetChars: number;
  toolName: string;
  access: TranscriptReadAccess;
};

export const readSessionTranscript = async ({
  orgId,
  workspaceId,
  sessionId,
  agentSessionId,
  cursor,
  textBudgetChars,
  toolName,
  access,
}: ReadSessionTranscriptArgs) => {
  const [row] = await db
    .select({
      id: agentSessionTable.id,
      status: agentSessionTable.status,
      activeLeafId: agentSessionTable.activeLeafId,
      title: agentSessionTable.title,
      agentId: agentSessionTable.agentId,
      triggerRunId: agentSessionTable.triggerRunId,
      parentAgentSessionId: agentSessionTable.parentAgentSessionId,
      createdAt: agentSessionTable.createdAt,
      lastTurnAt: agentSessionTable.lastTurnAt,
      agentName: agentTable.name,
    })
    .from(agentSessionTable)
    .leftJoin(agentTable, eq(agentTable.id, agentSessionTable.agentId))
    .where(
      and(
        eq(agentSessionTable.id, agentSessionId),
        eq(agentSessionTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);

  if (!row) return { error: NOT_FOUND };
  const hidden = new Set(await hiddenSessionIds(sessionId));
  const own =
    hidden.has(row.id) ||
    (row.triggerRunId !== null && hidden.has(row.triggerRunId));
  const parent = row.parentAgentSessionId
    ? (await loadDelegatedBy([row.parentAgentSessionId], workspaceId)).get(
        row.parentAgentSessionId,
      )
    : undefined;
  switch (access.kind) {
    case "transcript":
      if (own) return { error: OWN_TRANSCRIPT };
      break;
    case "past":
      if (
        own ||
        row.parentAgentSessionId != null ||
        row.agentId !== access.agentId
      ) {
        return { error: NOT_FOUND };
      }
      break;
    case "delegated":
      if (!parent || parent.agentId !== access.agentId) {
        return { error: NOT_FOUND };
      }
      break;
  }

  const decoded = cursor ? decodeCursor(cursor) : null;
  if (cursor && (!decoded || decoded.agentSessionId !== row.id)) {
    return {
      error: `Invalid cursor. Call ${toolName} again without a cursor to start from the beginning.`,
    };
  }

  const nodes = await loadActivePathNodes(row.id, row.activeLeafId);
  const firstUserNode = nodes.find((node) => node.role === "user");
  const firstUserMessages = await loadActivePathMessages(
    row.id,
    firstUserNode ? [firstUserNode] : [],
  );
  const label = await agentSessionLabelForLoaded({
    agentSession: row,
    messages: firstUserMessages,
  });
  const agentSession = {
    id: row.id,
    label: label.label,
    status: row.status,
    ...attributionOf(row),
    ...(row.parentAgentSessionId != null && parent?.agentName
      ? { delegatedByAgentName: parent.agentName }
      : {}),
  };
  const agentSessionPrefix = agentSessionStorageKeyPrefix({
    orgId,
    workspaceId,
    agentSessionId: row.id,
  });

  let startMessage = 0;
  let startPiece = 0;
  if (decoded) {
    const index = nodes.findIndex((node) => node.id === decoded.afterId);
    if (index === -1) {
      return {
        error: `The cursor no longer matches this Session's Active path. Call ${toolName} again without a cursor to start from the beginning.`,
      };
    }
    if (decoded.afterPiece === undefined) {
      startMessage = index + 1;
    } else {
      startMessage = index;
      startPiece = decoded.afterPiece + 1;
    }
  }

  const page: TranscriptMessage[] = [];
  let bytes = 0;
  let chars = 0;
  let nextCursor: string | null = null;
  const sliceSize = AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES;
  pageLoop: for (
    let sliceStart = startMessage;
    sliceStart < nodes.length &&
    page.length < AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES;
    sliceStart += sliceSize
  ) {
    const slice = nodes.slice(sliceStart, sliceStart + sliceSize);
    const messages = await loadActivePathMessages(row.id, slice);
    for (let offset = 0; offset < messages.length; offset++) {
      const message = messages[offset];
      const index = sliceStart + offset;
      if (!message) break;
      const pieces = splitStoredMessage(message);
      const firstPiece = index === startMessage ? startPiece : 0;
      for (
        let pieceIndex = firstPiece;
        pieceIndex < pieces.length;
        pieceIndex++
      ) {
        if (page.length >= AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES)
          break pageLoop;
        const piece = pieces[pieceIndex];
        if (!piece) break;
        const parts = (
          await Promise.all(
            piece.parts.map((part) => transcriptPart(part, agentSessionPrefix)),
          )
        ).filter(
          (part): part is z.infer<typeof transcriptPartSchema> => part !== null,
        );
        const shaped = {
          role: piece.speaker,
          createdAt: message.createdAt,
          parts,
        };
        const lastPiece = pieceIndex + 1 === pieces.length;
        const candidateCursor =
          index + 1 < nodes.length || !lastPiece
            ? encodeCursor({
                agentSessionId: row.id,
                afterId: message.id,
                ...(lastPiece ? {} : { afterPiece: pieceIndex }),
              })
            : null;
        const envelope = JSON.stringify({
          session: agentSession,
          messages: [],
          nextCursor: candidateCursor,
        });
        const separator = page.length > 0 ? 1 : 0;
        const maxChars = textBudgetChars - envelope.length - chars - separator;
        const maxBytes =
          AGENT_SESSION_TRANSCRIPT_PAGE_MAX_BYTES - bytes - separator;
        const serialized = JSON.stringify(shaped);
        const messageBytes = Buffer.byteLength(serialized);

        if (serialized.length > maxChars || messageBytes > maxBytes) {
          if (page.length > 0) break pageLoop;
          const preview = reduceTranscriptMessage(shaped, maxChars, maxBytes);
          if (!preview) return TRANSCRIPT_BUDGET_ERROR;
          page.push(preview);
          nextCursor = candidateCursor;
          break pageLoop;
        }
        page.push(shaped);
        bytes += messageBytes + separator;
        chars += serialized.length + separator;
        nextCursor = candidateCursor;
      }
    }
  }

  const result = { session: agentSession, messages: page, nextCursor };
  return JSON.stringify(result).length <= textBudgetChars
    ? readTranscriptOutputSchema.parse(result)
    : TRANSCRIPT_BUDGET_ERROR;
};

export const createAgentSessionTools = (
  orgId: string,
  workspaceId: string,
  sessionId: string,
  textBudgetChars = DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
) => {
  const listSessions = tool({
    description:
      "List the Sessions in this workspace, including delegated tasks, newest activity first, with an optional Agent, Trigger or time filter. Use readTranscript to read one.",
    inputSchema: listSessionsInputSchema,
    execute: async ({ agentId, triggerId, since, limit, offset }) => {
      const pageSize = limit ?? 20;
      const skip = offset ?? 0;
      const hidden = await hiddenSessionIds(sessionId);

      const where = and(
        eq(agentSessionTable.workspaceId, workspaceId),
        notInArray(agentSessionTable.id, hidden),
        or(
          isNull(agentSessionTable.triggerRunId),
          notInArray(agentSessionTable.triggerRunId, hidden),
        ),
        ...(agentId ? [eq(agentSessionTable.agentId, agentId)] : []),
        ...(triggerId ? [eq(triggerTable.id, triggerId)] : []),
        ...(since ? [gte(agentSessionTable.lastTurnAt, new Date(since))] : []),
      );

      const rows = await db
        .select({
          id: agentSessionTable.id,
          activeLeafId: agentSessionTable.activeLeafId,
          title: agentSessionTable.title,
          createdAt: agentSessionTable.createdAt,
          lastTurnAt: agentSessionTable.lastTurnAt,
          agentName: agentTable.name,
          parentAgentSessionId: agentSessionTable.parentAgentSessionId,
          triggerRunId: agentSessionTable.triggerRunId,
          a2aClientName: agentSessionTable.a2aClientName,
          triggerId: triggerTable.id,
          triggerName: triggerTable.name,
          triggerStartedAt: triggerRunTable.startedAt,
        })
        .from(agentSessionTable)
        .leftJoin(agentTable, eq(agentTable.id, agentSessionTable.agentId))
        .leftJoin(
          triggerRunTable,
          eq(triggerRunTable.id, agentSessionTable.triggerRunId),
        )
        .leftJoin(triggerTable, eq(triggerTable.id, triggerRunTable.triggerId))
        .where(where)
        .orderBy(
          sql`${agentSessionTable.lastTurnAt} desc nulls last`,
          desc(agentSessionTable.createdAt),
          desc(agentSessionTable.id),
        )
        .limit(pageSize)
        .offset(skip);

      const labels = await loadAgentSessionLabels(
        rows.map((row) => ({
          id: row.id,
          activeLeafId: row.activeLeafId,
          title: row.title,
          createdAt: row.createdAt,
          lastTurnAt: row.lastTurnAt,
          triggerLabel:
            row.triggerRunId && row.triggerName
              ? {
                  triggerName: row.triggerName,
                  startedAt: row.triggerStartedAt,
                }
              : null,
        })),
      );
      const delegatedBy = await loadDelegatedBy(
        rows.flatMap((row) =>
          row.parentAgentSessionId ? [row.parentAgentSessionId] : [],
        ),
        workspaceId,
      );

      return listSessionsOutputSchema.parse({
        sessions: rows.map((row) => {
          const delegatedByAgentName = row.parentAgentSessionId
            ? delegatedBy.get(row.parentAgentSessionId)?.agentName
            : undefined;
          return {
            id: row.id,
            label: agentSessionLabelFromLookup(labels, row).label,
            createdAt: row.createdAt,
            lastTurnAt: row.lastTurnAt,
            ...attributionOf(row),
            ...(delegatedByAgentName ? { delegatedByAgentName } : {}),
            ...(row.triggerId ? { triggerId: row.triggerId } : {}),
            ...(row.triggerRunId ? { triggerRunId: row.triggerRunId } : {}),
            ...(row.a2aClientName ? { a2aClientName: row.a2aClientName } : {}),
          };
        }),
      });
    },
  });

  const readTranscript = tool({
    description:
      "Read one page of a Session's Transcript, oldest message first. A page " +
      `holds at most ${AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES} messages and ` +
      `${AGENT_SESSION_TRANSCRIPT_PAGE_MAX_BYTES / 1024} KiB; an oversized message ` +
      "exceeding the byte budget is shortened to a truncated preview on a " +
      "page of its own. " +
      "If a preview cannot fit the model's budget, the page returns a budget error. " +
      "A Session in another Workspace, or this Session itself, cannot be read. " +
      "Pass the returned nextCursor to read the next page.",
    inputSchema: readTranscriptInputSchema,
    execute: async ({ agentSessionId, cursor }) =>
      readSessionTranscript({
        orgId,
        workspaceId,
        sessionId,
        agentSessionId,
        cursor,
        textBudgetChars,
        toolName: "readTranscript",
        access: { kind: "transcript" },
      }),
  });

  return { listSessions, readTranscript };
};
