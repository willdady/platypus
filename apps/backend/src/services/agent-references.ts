import type { db } from "../index.ts";
import { agent as agentTable } from "../db/schema.ts";
import { sql } from "drizzle-orm";

type ArrayRefField = "skillIds" | "toolSetIds";

type Executor = Pick<typeof db, "update">;

export const scrubDeletedResourceReference = async (
  executor: Executor,
  field: ArrayRefField,
  resourceId: string,
): Promise<void> => {
  const holdsId = JSON.stringify([resourceId]);
  if (field === "skillIds") {
    await executor
      .update(agentTable)
      .set({
        skillIds: sql`${agentTable.skillIds} - ${resourceId}`,
        updatedAt: new Date(),
      })
      .where(sql`${agentTable.skillIds} @> ${holdsId}::jsonb`);
  } else {
    await executor
      .update(agentTable)
      .set({
        toolSetIds: sql`${agentTable.toolSetIds} - ${resourceId}`,
        updatedAt: new Date(),
      })
      .where(sql`${agentTable.toolSetIds} @> ${holdsId}::jsonb`);
  }
};
