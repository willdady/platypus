import { and, asc, eq, exists, gte, isNull, or } from "drizzle-orm";
import { db } from "../index.ts";
import {
  agent as agentTable,
  agentSession as agentSessionTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import {
  lastActiveAtDescSql,
  lastActiveAtOf,
} from "./agent-session-activity.ts";
import { runHeartbeatCutoff } from "../runs/agent-session-run-heartbeat.ts";

export type AgentWorkspaceActivity = {
  lastActiveAt: Date | null;
  isRunning: boolean;
};

export const agentWorkspaceActivity = async (
  workspaceId: string,
): Promise<Map<string, AgentWorkspaceActivity>> => {
  const cutoff = runHeartbeatCutoff();
  const [agents, activeSessions, runningSessions] = await Promise.all([
    db
      .select({ id: agentTable.id })
      .from(agentTable)
      .innerJoin(workspaceTable, eq(workspaceTable.id, workspaceId))
      .where(
        and(
          or(
            eq(agentTable.workspaceId, workspaceTable.id),
            eq(agentTable.organizationId, workspaceTable.organizationId),
          ),
          exists(
            db
              .select({ id: agentSessionTable.id })
              .from(agentSessionTable)
              .where(
                and(
                  eq(agentSessionTable.agentId, agentTable.id),
                  eq(agentSessionTable.workspaceId, workspaceId),
                ),
              ),
          ),
        ),
      ),
    // why: the partial index on own Sessions has one row per Agent in this order
    db
      .selectDistinctOn([agentSessionTable.agentId], {
        agentId: agentSessionTable.agentId,
        lastTurnAt: agentSessionTable.lastTurnAt,
        createdAt: agentSessionTable.createdAt,
      })
      .from(agentSessionTable)
      .where(
        and(
          eq(agentSessionTable.workspaceId, workspaceId),
          isNull(agentSessionTable.triggerRunId),
          isNull(agentSessionTable.a2aEndpointId),
          isNull(agentSessionTable.parentAgentSessionId),
        ),
      )
      .orderBy(asc(agentSessionTable.agentId), lastActiveAtDescSql),
    // why: only live runs decide the running state, so this reads running rows alone
    db
      .selectDistinct({ agentId: agentSessionTable.agentId })
      .from(agentSessionTable)
      .where(
        and(
          eq(agentSessionTable.workspaceId, workspaceId),
          eq(agentSessionTable.status, "running"),
          gte(agentSessionTable.runHeartbeatAt, cutoff),
        ),
      ),
  ]);

  const activity = new Map<string, AgentWorkspaceActivity>();
  for (const agent of agents) {
    activity.set(agent.id, { lastActiveAt: null, isRunning: false });
  }
  for (const session of activeSessions) {
    const lastActiveAt = lastActiveAtOf(session);
    const existing = activity.get(session.agentId);
    if (existing) {
      existing.lastActiveAt = lastActiveAt;
    } else {
      activity.set(session.agentId, { lastActiveAt, isRunning: false });
    }
  }
  for (const session of runningSessions) {
    const existing = activity.get(session.agentId);
    if (existing) {
      existing.isRunning = true;
    } else {
      activity.set(session.agentId, { lastActiveAt: null, isRunning: true });
    }
  }
  return activity;
};
