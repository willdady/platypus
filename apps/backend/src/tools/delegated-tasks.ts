import { tool } from "ai";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  AGENT_SESSION_TRANSCRIPT_PAGE_MAX_BYTES,
  AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES,
  agentSessionStatusSchema,
} from "@platypus/schemas";
import { db } from "../index.ts";
import {
  agent as agentTable,
  agentSession as agentSessionTable,
} from "../db/schema.ts";
import {
  agentSessionLabelTextFromLookup,
  loadAgentSessionLabels,
} from "../services/agent-session-label.ts";
import {
  readSessionTranscript,
  readTranscriptInputSchema,
} from "./sessions.ts";
import {
  LIST_DELEGATED_TASKS_TOOL_NAME,
  READ_DELEGATED_TASK_TOOL_NAME,
} from "./turn-tool-names.ts";

export const LIST_DELEGATED_TASKS_DEFAULT_LIMIT = 20;
export const LIST_DELEGATED_TASKS_MAX_LIMIT = 50;

const listDelegatedTasksInputSchema = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(LIST_DELEGATED_TASKS_MAX_LIMIT)
    .optional()
    .describe(
      `Maximum number of delegated tasks to return (1-${LIST_DELEGATED_TASKS_MAX_LIMIT}, default ${LIST_DELEGATED_TASKS_DEFAULT_LIMIT})`,
    ),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe("Number of delegated tasks to skip, for paging"),
});

const delegatedTaskSchema = z.object({
  id: z.string(),
  agentName: z.string().nullable(),
  task: z.string(),
  status: agentSessionStatusSchema,
  createdAt: z.date(),
  // why: only the Session that started a task can continue it
  startedHere: z.boolean(),
});

const listDelegatedTasksOutputSchema = z.object({
  tasks: z.array(delegatedTaskSchema),
});

export type CreateDelegatedTaskToolsArgs = {
  orgId: string;
  workspaceId: string;
  agentId: string;
  sessionId: string;
  textBudgetChars: number;
};

export const createDelegatedTaskTools = ({
  orgId,
  workspaceId,
  agentId,
  sessionId,
  textBudgetChars,
}: CreateDelegatedTaskToolsArgs) => {
  const listDelegatedTasks = tool({
    description:
      "List the tasks this Agent delegated, newest first, with each delegated Session's id, the Agent that did it, the task's first line as its label shows it, its status, when it was created and whether this conversation started it. Only those with startedHere can be continued, by passing the id to the delegate Tool as sessionId. Use readDelegatedTask to read one. Returns an empty list when this Agent has delegated nothing.",
    inputSchema: listDelegatedTasksInputSchema,
    execute: async ({ limit, offset }) => {
      const pageSize = limit ?? LIST_DELEGATED_TASKS_DEFAULT_LIMIT;
      const skip = offset ?? 0;

      const parentSession = alias(agentSessionTable, "parent_session");
      const rows = await db
        .select({
          id: agentSessionTable.id,
          activeLeafId: agentSessionTable.activeLeafId,
          title: agentSessionTable.title,
          createdAt: agentSessionTable.createdAt,
          lastTurnAt: agentSessionTable.lastTurnAt,
          status: agentSessionTable.status,
          agentName: agentTable.name,
          parentAgentSessionId: agentSessionTable.parentAgentSessionId,
        })
        .from(agentSessionTable)
        .innerJoin(
          parentSession,
          eq(parentSession.id, agentSessionTable.parentAgentSessionId),
        )
        .leftJoin(agentTable, eq(agentTable.id, agentSessionTable.agentId))
        .where(
          and(
            eq(agentSessionTable.workspaceId, workspaceId),
            eq(parentSession.agentId, agentId),
            eq(parentSession.workspaceId, workspaceId),
          ),
        )
        .orderBy(desc(agentSessionTable.createdAt), desc(agentSessionTable.id))
        .limit(pageSize)
        .offset(skip);

      const labels = await loadAgentSessionLabels(
        rows.map((row) => ({
          id: row.id,
          activeLeafId: row.activeLeafId,
          title: row.title,
          createdAt: row.createdAt,
          lastTurnAt: row.lastTurnAt,
        })),
      );

      return listDelegatedTasksOutputSchema.parse({
        tasks: rows.map((row) => ({
          id: row.id,
          agentName: row.agentName,
          task: agentSessionLabelTextFromLookup(labels, row),
          status: row.status,
          createdAt: row.createdAt,
          startedHere: row.parentAgentSessionId === sessionId,
        })),
      });
    },
  });

  const readDelegatedTask = tool({
    description:
      "Read one page of a delegated task's Session Transcript, oldest message first. A page " +
      `holds at most ${AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES} messages and ` +
      `${AGENT_SESSION_TRANSCRIPT_PAGE_MAX_BYTES / 1024} KiB; an oversized message ` +
      "exceeding the byte budget is shortened to a truncated preview on a " +
      "page of its own. If a preview cannot fit the model's budget, the page " +
      "returns a budget error. It opens only tasks this Agent delegated in " +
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
        toolName: READ_DELEGATED_TASK_TOOL_NAME,
        access: { kind: "delegated", agentId },
      }),
  });

  return {
    [LIST_DELEGATED_TASKS_TOOL_NAME]: listDelegatedTasks,
    [READ_DELEGATED_TASK_TOOL_NAME]: readDelegatedTask,
  };
};
