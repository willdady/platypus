import { and, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "../index.ts";
import { agentSession as agentSessionTable } from "../db/schema.ts";
import {
  agentSessionRunStale,
  runHeartbeatCutoff,
} from "../runs/agent-session-run-heartbeat.ts";

export type AgentWorkspaceActivity = {
  lastActiveAt: Date | null;
  isRunning: boolean;
};

export const agentWorkspaceActivity = async (
  workspaceId: string,
): Promise<Map<string, AgentWorkspaceActivity>> => {
  const cutoff = runHeartbeatCutoff();
  const rows = await db
    .select({
      agentId: agentSessionTable.agentId,
      lastActiveAt:
        sql<Date | null>`max(case when ${agentSessionTable.triggerRunId} is null and ${agentSessionTable.a2aEndpointId} is null and ${agentSessionTable.parentAgentSessionId} is null then coalesce(${agentSessionTable.lastTurnAt}, ${agentSessionTable.createdAt}) else null end)`.mapWith(
          agentSessionTable.lastTurnAt,
        ),
      running: sql<number>`max(case when ${agentSessionTable.status} = ${"running"} and not(${agentSessionRunStale(cutoff)}) then 1 else 0 end)`,
    })
    .from(agentSessionTable)
    .where(
      and(
        eq(agentSessionTable.workspaceId, workspaceId),
        isNotNull(agentSessionTable.agentId),
      ),
    )
    .groupBy(agentSessionTable.agentId);

  const activity = new Map<string, AgentWorkspaceActivity>();
  for (const row of rows) {
    if (!row.agentId) continue;
    activity.set(row.agentId, {
      lastActiveAt: row.lastActiveAt,
      isRunning: Number(row.running) === 1,
    });
  }
  return activity;
};
