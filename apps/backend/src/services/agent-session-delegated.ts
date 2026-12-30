import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type {
  AgentSessionDelegatedBy,
  DelegatedRequest,
} from "@platypus/schemas";
import { db } from "../index.ts";
import {
  agent as agentTable,
  agentSession as agentSessionTable,
  agentSessionInbox as agentSessionInboxTable,
  agentSessionMessage as agentSessionMessageTable,
  agentSessionTurn as agentSessionTurnTable,
} from "../db/schema.ts";
import { taskRequestText } from "./task-result.ts";

type StoredRequest = DelegatedRequest & { agentSessionId: string; at: Date };

const isPending = ({ status }: DelegatedRequest): boolean =>
  status === "running" || status === "waiting";

export const loadDelegatedRequests = async (
  agentSessionIds: readonly string[],
): Promise<Map<string, DelegatedRequest[]>> => {
  if (agentSessionIds.length === 0) return new Map();
  const turns = await db
    .select({
      agentSessionId: agentSessionTurnTable.agentSessionId,
      messageId: agentSessionTurnTable.messageId,
      turnId: agentSessionTurnTable.id,
      toolCallId: agentSessionTurnTable.parentToolCallId,
      status: agentSessionTurnTable.status,
      at: agentSessionTurnTable.startedAt,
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
    .where(inArray(agentSessionTurnTable.agentSessionId, [...agentSessionIds]));
  const entries = await db
    .select()
    .from(agentSessionInboxTable)
    .where(
      and(
        inArray(agentSessionInboxTable.agentSessionId, [...agentSessionIds]),
        isNotNull(agentSessionInboxTable.parentToolCallId),
      ),
    );

  const turnById = new Map(turns.map((turn) => [turn.turnId, turn]));
  const openedBy = new Set(turns.map(({ messageId }) => messageId));
  const joining = entries
    // why: a request read too late opened a Turn, which is already listed
    .filter(({ id }) => !openedBy.has(id))
    .map((entry) => {
      const turn = entry.takenBy ? turnById.get(entry.takenBy) : undefined;
      const read = entry.state === "delivered" ? turn : undefined;
      return {
        agentSessionId: entry.agentSessionId,
        messageId: entry.id,
        turnId: entry.state === "waiting" ? null : (turn?.turnId ?? null),
        toolCallId: entry.parentToolCallId,
        status:
          entry.state === "waiting"
            ? ("waiting" as const)
            : (read?.status ?? ("not_done" as const)),
        ...(read ? { joined: true as const } : {}),
        at: entry.createdAt,
        parts: entry.parts,
      };
    });
  const requests: StoredRequest[] = [...turns, ...joining]
    .sort((left, right) => left.at.getTime() - right.at.getTime())
    .map(({ parts, ...request }) => ({
      ...request,
      ...(parts && isPending(request) ? { task: taskRequestText(parts) } : {}),
    }));
  return new Map(
    [...Map.groupBy(requests, (request) => request.agentSessionId)].map(
      ([id, own]) => [
        id,
        own.map(({ agentSessionId: _, at: __, ...request }) => request),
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
