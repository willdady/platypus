import { sql } from "drizzle-orm";
import { agentSession as agentSessionTable } from "../db/schema.ts";

export function lastActiveAtOf(agentSession: {
  lastTurnAt: Date | null;
  createdAt: Date;
}): Date {
  return agentSession.lastTurnAt ?? agentSession.createdAt;
}

export const lastActiveAtDescSql = sql<Date>`coalesce(${agentSessionTable.lastTurnAt}, ${agentSessionTable.createdAt}) desc`;
