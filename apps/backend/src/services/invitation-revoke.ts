import { and, eq, type SQL } from "drizzle-orm";
import type { Executor } from "../index.ts";
import { invitation as invitationTable } from "../db/schema.ts";

export const revokePendingInvitations = async (
  database: Executor,
  { invitedBy, organizationId }: { invitedBy: string; organizationId?: string },
): Promise<void> => {
  const conditions: SQL[] = [
    eq(invitationTable.invitedBy, invitedBy),
    eq(invitationTable.status, "pending"),
  ];
  if (organizationId) {
    conditions.push(eq(invitationTable.organizationId, organizationId));
  }
  await database.delete(invitationTable).where(and(...conditions));
};
