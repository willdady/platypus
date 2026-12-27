import { and, eq, exists, gte, isNull, or, sql } from "drizzle-orm";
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
  // why: the filters match idx_agent_session_workspace_agent_last_active, and LIMIT 1 reads one own Session per Agent
  const latestOwnSession = db
    .select({
      lastTurnAt: agentSessionTable.lastTurnAt,
      createdAt: agentSessionTable.createdAt,
    })
    .from(agentSessionTable)
    .where(
      and(
        eq(agentSessionTable.workspaceId, workspaceId),
        eq(agentSessionTable.agentId, agentTable.id),
        isNull(agentSessionTable.triggerRunId),
        isNull(agentSessionTable.a2aEndpointId),
        isNull(agentSessionTable.parentAgentSessionId),
      ),
    )
    .orderBy(lastActiveAtDescSql)
    .limit(1)
    .as("latest_own_session");
  const [activityRows, runningSessions] = await Promise.all([
    // why: a Session can only be created for a Workspace Agent or a Shared Agent (agent-session-sink resolves the Agent in this Workspace), so other Workspaces' Agents are not probed
    db
      .select({
        agentId: agentTable.id,
        lastTurnAt: latestOwnSession.lastTurnAt,
        createdAt: latestOwnSession.createdAt,
      })
      .from(agentTable)
      .leftJoinLateral(latestOwnSession, sql`true`)
      .where(
        and(
          or(
            eq(agentTable.workspaceId, workspaceId),
            isNull(agentTable.workspaceId),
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
  for (const row of activityRows) {
    entryOf(row.agentId).lastActiveAt =
      row.createdAt === null
        ? null
        : lastActiveAtOf({
            lastTurnAt: row.lastTurnAt,
            createdAt: row.createdAt,
          });
  }
  for (const session of runningSessions) {
    entryOf(session.agentId).isRunning = true;
  }
  return activity;
};
