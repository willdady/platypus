import { and, eq, lte } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../index.ts";
import {
  invitation as invitationTable,
  invitationBlueprint as invitationBlueprintTable,
  organization as organizationTable,
  organizationMember as organizationMemberTable,
} from "../db/schema.ts";

export type InvitationCreateInput = {
  orgId: string;
  inviter: { id: string; isSuperAdmin: boolean };
  email: string;
  workspaceName: string | null;
  blueprintIds: readonly string[];
  expiresAt: Date;
};

export const createInvitation = (input: InvitationCreateInput) =>
  db.transaction(async (tx) => {
    // why: same Organization row lock as demotion, so the role re-read below is serialized with it
    await tx
      .select({ id: organizationTable.id })
      .from(organizationTable)
      .where(eq(organizationTable.id, input.orgId))
      .for("update");

    if (!input.inviter.isSuperAdmin) {
      const [membership] = await tx
        .select({ role: organizationMemberTable.role })
        .from(organizationMemberTable)
        .where(
          and(
            eq(organizationMemberTable.organizationId, input.orgId),
            eq(organizationMemberTable.userId, input.inviter.id),
          ),
        )
        .limit(1);
      if (membership?.role !== "admin") return null;
    }

    await tx
      .update(invitationTable)
      .set({ status: "expired" })
      .where(
        and(
          eq(invitationTable.organizationId, input.orgId),
          eq(invitationTable.email, input.email),
          eq(invitationTable.status, "pending"),
          lte(invitationTable.expiresAt, new Date()),
        ),
      );

    const invitationId = nanoid();
    const token = nanoid();
    const [row] = await tx
      .insert(invitationTable)
      .values({
        id: invitationId,
        email: input.email,
        organizationId: input.orgId,
        invitedBy: input.inviter.id,
        status: "pending",
        workspaceName: input.workspaceName,
        token,
        expiresAt: input.expiresAt,
      })
      .returning();

    if (input.blueprintIds.length > 0) {
      await tx.insert(invitationBlueprintTable).values(
        input.blueprintIds.map((blueprintId, position) => ({
          id: nanoid(),
          invitationId,
          blueprintId,
          position,
        })),
      );
    }
    return row;
  });
