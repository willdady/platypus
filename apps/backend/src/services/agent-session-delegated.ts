import { and, eq, inArray } from "drizzle-orm";
import type { AgentSessionDelegatedBy } from "@platypus/schemas";
import { db } from "../index.ts";
import {
  agent as agentTable,
  agentSession as agentSessionTable,
} from "../db/schema.ts";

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
