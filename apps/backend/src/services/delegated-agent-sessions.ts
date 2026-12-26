import { inArray } from "drizzle-orm";
import type { AgentSessionStatus } from "@platypus/schemas";
import type { db, Tx } from "../index.ts";
import { agentSession as agentSessionTable } from "../db/schema.ts";
import { agentSessionRunIsLive } from "../runs/agent-session-run-heartbeat.ts";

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
