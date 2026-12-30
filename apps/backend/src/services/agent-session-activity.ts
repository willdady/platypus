import { sql } from "drizzle-orm";
import { agentSession as agentSessionTable } from "../db/schema.ts";

export const lastActiveAtOf = (agentSession: {
  lastTurnAt: Date | null;
  createdAt: Date;
}): Date => agentSession.lastTurnAt ?? agentSession.createdAt;

export const lastActiveAtDescSql = sql<Date>`coalesce(${agentSessionTable.lastTurnAt}, ${agentSessionTable.createdAt}) desc`;
