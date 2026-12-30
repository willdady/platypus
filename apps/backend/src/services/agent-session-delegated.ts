import { and, asc, eq, inArray } from "drizzle-orm";
import type {
  AgentSessionDelegatedBy,
  DelegatedRequest,
} from "@platypus/schemas";
import { db } from "../index.ts";
import {
  agent as agentTable,
  agentSession as agentSessionTable,
  agentSessionMessage as agentSessionMessageTable,
  agentSessionTurn as agentSessionTurnTable,
} from "../db/schema.ts";
import { taskRequestText } from "./task-result.ts";

export const loadDelegatedRequests = async (
  agentSessionIds: readonly string[],
): Promise<Map<string, DelegatedRequest[]>> => {
  if (agentSessionIds.length === 0) return new Map();
  const rows = await db
    .select({
      agentSessionId: agentSessionTurnTable.agentSessionId,
      turnId: agentSessionTurnTable.id,
      toolCallId: agentSessionTurnTable.parentToolCallId,
      status: agentSessionTurnTable.status,
      parts: agentSessionMessageTable.parts,
    })
    .from(agentSessionTurnTable)
    // why: a waiting parent saves its Tool call only once the task ends, so the text of a running one is read here
    .leftJoin(
      agentSessionMessageTable,
      and(
        eq(agentSessionTurnTable.status, "running"),
        eq(
          agentSessionMessageTable.agentSessionId,
          agentSessionTurnTable.agentSessionId,
        ),
        eq(agentSessionMessageTable.id, agentSessionTurnTable.messageId),
      ),
    )
    .where(inArray(agentSessionTurnTable.agentSessionId, [...agentSessionIds]))
    .orderBy(asc(agentSessionTurnTable.startedAt));
  return new Map(
    [...Map.groupBy(rows, (row) => row.agentSessionId)].map(
      ([id, requests]) => [
        id,
        requests.map(({ agentSessionId: _, parts, ...request }) => ({
          ...request,
          ...(parts ? { task: taskRequestText(parts) } : {}),
        })),
      ],
    ),
  );
};

export const loadDelegatedBy = async (
  parentAgentSessionIds: readonly string[],
  workspaceId: string,
): Promise<Map<string, AgentSessionDelegatedBy>> => {
  const wanted = [...new Set(parentAgentSessionIds)];
  if (wanted.length === 0) return new Map();
  const rows = await db
    .select({
      id: agentSessionTable.id,
      agentId: agentSessionTable.agentId,
      triggerRunId: agentSessionTable.triggerRunId,
      agentName: agentTable.name,
    })
    .from(agentSessionTable)
    .innerJoin(agentTable, eq(agentTable.id, agentSessionTable.agentId))
    .where(
      and(
        inArray(agentSessionTable.id, wanted),
        eq(agentSessionTable.workspaceId, workspaceId),
      ),
    );
  return new Map(
    rows.map((row) => [
      row.id,
      {
        agentSessionId: row.id,
        agentId: row.agentId,
        agentName: row.agentName,
        triggerRunId: row.triggerRunId,
      },
    ]),
  );
};
