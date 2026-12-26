import { tool, type Tool } from "ai";
import { z } from "zod";
import {
  AGENT_SESSION_TRANSCRIPT_PAGE_MAX_BYTES,
  AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES,
} from "@platypus/schemas";
import {
  readSessionTranscript,
  readTranscriptInputSchema,
} from "./sessions.ts";
import {
  READ_PAST_SESSION_TOOL_NAME,
  SEARCH_PAST_SESSIONS_TOOL_NAME,
} from "./turn-tool-names.ts";
import {
  searchPastSessionRecaps,
  type MemorySearchCaller,
} from "../services/memory-search.ts";

export const PAST_SESSION_SEARCH_DEFAULT_LIMIT = 5;
export const PAST_SESSION_SEARCH_MAX_LIMIT = 20;

export type CreatePastSessionToolsArgs = {
  orgId: string;
  workspaceId: string;
  agentId: string;
  sessionId: string;
  textBudgetChars: number;
  caller: MemorySearchCaller;
};

export const createPastSessionTools = ({
  orgId,
  workspaceId,
  agentId,
  sessionId,
  textBudgetChars,
  caller,
}: CreatePastSessionToolsArgs): Record<string, Tool> => {
  const searchPastSessions = tool({
    description:
      "Search the recaps of this Agent's earlier Sessions in this Workspace, by keyword and, when the Workspace has a Memory Embedding Provider, by meaning. Returns each matching Session's id, the date it was last active, its recap and where it came from. " +
      (caller.kind === "a2a" ? "" : "Use readPastSession to open one. ") +
      "Returns an empty list when nothing matches.",
    inputSchema: z.object({
      query: z.string().describe("What to search for"),
      limit: z
        .number()
        .int()
        .min(1)
        .max(PAST_SESSION_SEARCH_MAX_LIMIT)
        .optional()
        .describe(
          `Maximum number of Sessions to return (1-${PAST_SESSION_SEARCH_MAX_LIMIT}, default ${PAST_SESSION_SEARCH_DEFAULT_LIMIT})`,
        ),
    }),
    execute: async ({ query, limit }, { abortSignal }) =>
      searchPastSessionRecaps({
        orgId,
        workspaceId,
        agentId,
        sessionId,
        caller,
        query,
        limit: limit ?? PAST_SESSION_SEARCH_DEFAULT_LIMIT,
        signal: abortSignal,
      }),
  });

  const tools: Record<string, Tool> = {
    [SEARCH_PAST_SESSIONS_TOOL_NAME]: searchPastSessions,
  };
  if (caller.kind !== "a2a") {
    tools[READ_PAST_SESSION_TOOL_NAME] = tool({
      description:
        "Read one page of an earlier Session's Transcript, oldest message first. A page " +
        `holds at most ${AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES} messages and ` +
        `${AGENT_SESSION_TRANSCRIPT_PAGE_MAX_BYTES / 1024} KiB; an oversized message ` +
        "exceeding the byte budget is shortened to a truncated preview on a " +
        "page of its own. If a preview cannot fit the model's budget, the page " +
        "returns a budget error. It opens only this Agent's earlier Sessions in " +
        "this Workspace, and any other id is reported as not found. " +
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
          toolName: READ_PAST_SESSION_TOOL_NAME,
          access: { kind: "past", agentId },
        }),
    });
  }
  return tools;
};

export {
  createFactTools,
  createMemoryFactTools,
  createMemoryFactsTools,
  createUserFactTools,
} from "./memory-facts.ts";
