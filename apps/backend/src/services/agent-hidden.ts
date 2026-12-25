import { eq } from "drizzle-orm";
import { db } from "../index.ts";
import {
  workspaceAgentHidden as hiddenTable,
  workspaceAgentPin as pinTable,
} from "../db/schema.ts";
import type { ScopeContext } from "../scope.ts";
import { requireScoped } from "./scoped-resource.ts";
import { agentHiddenWhere, agentPinWhere } from "./agent-marks.ts";

export const hiddenAgentIds = async (
  workspaceId: string,
): Promise<Set<string>> => {
  const rows = await db
    .select({ agentId: hiddenTable.agentId })
    .from(hiddenTable)
    .where(eq(hiddenTable.workspaceId, workspaceId));
  return new Set(rows.map((r) => r.agentId));
};

export const hideAgent = async (
  ctx: ScopeContext,
  agentId: string,
): Promise<void> => {
  await requireScoped(db, "agent", agentId, ctx);
  await db.transaction(async (tx) => {
    await tx
      .insert(hiddenTable)
      .values({ workspaceId: ctx.workspaceId, agentId })
      .onConflictDoNothing();
    await tx.delete(pinTable).where(agentPinWhere(ctx.workspaceId, agentId));
  });
};

export const unhideAgent = async (
  ctx: ScopeContext,
  agentId: string,
): Promise<void> => {
  await requireScoped(db, "agent", agentId, ctx);
  await db
    .delete(hiddenTable)
    .where(agentHiddenWhere(ctx.workspaceId, agentId));
};
