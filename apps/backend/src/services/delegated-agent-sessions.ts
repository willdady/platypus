import { and, eq, gte, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { AgentSessionStatus } from "@platypus/schemas";
import type { db, Tx } from "../index.ts";
import { agentSession as agentSessionTable } from "../db/schema.ts";
import {
  agentSessionRunIsLive,
  runHeartbeatCutoff,
} from "../runs/agent-session-run-heartbeat.ts";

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

export const liveDelegatedAgentSessionIds = async (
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
        eq(agentSessionTable.status, "running"),
        gte(agentSessionTable.runHeartbeatAt, runHeartbeatCutoff(now)),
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
        eq(agentSessionTable.status, "running"),
        gte(agentSessionTable.runHeartbeatAt, runHeartbeatCutoff()),
      ),
    )
    .limit(1);
  return row !== undefined;
};
