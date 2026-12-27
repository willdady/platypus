import { and, asc, eq, exists, gte, isNull } from "drizzle-orm";
import { db } from "../index.ts";
import {
  agent as agentTable,
  agentSession as agentSessionTable,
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
  const [agents, latestOwnSessions, runningSessions] = await Promise.all([
    // why: every Agent with any Session here gets an entry, as the old grouped scan did
    db
      .select({ id: agentTable.id })
      .from(agentTable)
      .where(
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
    // why: these filters match the partial index on own Sessions, one row per Agent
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
  const entryOf = (agentId: string): AgentWorkspaceActivity => {
    let entry = activity.get(agentId);
    if (!entry) {
      entry = { lastActiveAt: null, isRunning: false };
      activity.set(agentId, entry);
    }
    return entry;
  };
  for (const agent of agents) entryOf(agent.id);
  for (const session of latestOwnSessions) {
    entryOf(session.agentId).lastActiveAt = lastActiveAtOf(session);
  }
  for (const session of runningSessions) {
    entryOf(session.agentId).isRunning = true;
  }
  return activity;
};
