import { and, eq, exists, inArray, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { AgentSessionStatus } from "@platypus/schemas";
import type { db, Tx } from "../index.ts";
import {
  agentSession as agentSessionTable,
  agentSessionInbox as agentSessionInboxTable,
} from "../db/schema.ts";
import {
  agentSessionRunIsLive,
  liveAgentSessionRun,
} from "../runs/agent-session-run-heartbeat.ts";

export const MAX_RUNNING_DELEGATED_TASKS = 10;

export const TOO_MANY_DELEGATED_TASKS_MESSAGE = `This task was not started: ${MAX_RUNNING_DELEGATED_TASKS} tasks delegated from this conversation are already unfinished, which is the most allowed at once. Do not retry it until you have received a result from one of them.`;

export const delegatedAgentSessionIds = async (
  database: typeof db | Tx,
  parentAgentSessionIds: readonly string[],
): Promise<string[]> => {
  const wanted = [...new Set(parentAgentSessionIds)];
  if (wanted.length === 0) return [];
  const rows = await database
    .select({ id: agentSessionTable.id })
    .from(agentSessionTable)
    .where(inArray(agentSessionTable.parentAgentSessionId, wanted));
  return rows.map(({ id }) => id);
};

// why: one between two Turns has a request waiting to start the next, so stopping only the live ones would let it go on
export const unfinishedDelegatedAgentSessionIds = async (
  database: typeof db | Tx,
  parentAgentSessionId: string,
  workspaceId: string,
  now: number = Date.now(),
): Promise<string[]> => {
  const rows = await database
    .select({ id: agentSessionTable.id })
    .from(agentSessionTable)
    .where(
      and(
        eq(agentSessionTable.parentAgentSessionId, parentAgentSessionId),
        eq(agentSessionTable.workspaceId, workspaceId),
        or(
          liveAgentSessionRun(now),
          exists(
            database
              .select({ id: agentSessionInboxTable.id })
              .from(agentSessionInboxTable)
              .where(
                and(
                  eq(
                    agentSessionInboxTable.agentSessionId,
                    agentSessionTable.id,
                  ),
                  eq(agentSessionInboxTable.state, "waiting"),
                ),
              ),
          ),
        ),
      ),
    );
  return rows.map(({ id }) => id);
};

export const anyAgentSessionRunIsLive = async (
  database: typeof db | Tx,
  agentSessionIds: readonly string[],
): Promise<boolean> => {
  const wanted = [...new Set(agentSessionIds)];
  if (wanted.length === 0) return false;
  const rows: {
    status: AgentSessionStatus;
    runHeartbeatAt: Date;
  }[] = await database
    .select({
      status: agentSessionTable.status,
      runHeartbeatAt: agentSessionTable.runHeartbeatAt,
    })
    .from(agentSessionTable)
    .where(inArray(agentSessionTable.id, wanted));
  return rows.some((row) => agentSessionRunIsLive(row));
};

export const anyDelegatedTaskRunIsLive = async (
  database: typeof db | Tx,
  {
    parentAgentId,
    workspaceId,
  }: { parentAgentId: string; workspaceId?: string },
): Promise<boolean> => {
  const parentSession = alias(agentSessionTable, "parent_session");
  const [row] = await database
    .select({ id: agentSessionTable.id })
    .from(agentSessionTable)
    .innerJoin(
      parentSession,
      eq(parentSession.id, agentSessionTable.parentAgentSessionId),
    )
    .where(
      and(
        eq(parentSession.agentId, parentAgentId),
        ...(workspaceId !== undefined
          ? [eq(parentSession.workspaceId, workspaceId)]
          : []),
        liveAgentSessionRun(),
      ),
    )
    .limit(1);
  return row !== undefined;
};
