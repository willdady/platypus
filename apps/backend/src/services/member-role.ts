import { and, eq } from "drizzle-orm";
import { db } from "../index.ts";
import { organizationMember } from "../db/schema.ts";
import { NotFoundError } from "../errors.ts";
import { revokePendingInvitations } from "./invitation-revoke.ts";
import { requireAdminRemains } from "./last-admin-guard.ts";

export const changeMemberRole = ({
  orgId,
  memberId,
  role,
  actorUserId,
}: {
  orgId: string;
  memberId: string;
  role: (typeof organizationMember.$inferSelect)["role"];
  actorUserId: string;
}) =>
  db.transaction(async (tx) => {
    const target =
      role === "member"
        ? await requireAdminRemains(tx, {
            orgId,
            memberId,
            actorUserId,
            loss: "demote",
          })
        : undefined;
    const [updated] = await tx
      .update(organizationMember)
      .set({ role, updatedAt: new Date() })
      .where(
        and(
          eq(organizationMember.id, memberId),
          eq(organizationMember.organizationId, orgId),
        ),
      )
      .returning();
    if (!updated) throw new NotFoundError("Member not found");
    if (target) {
      await revokePendingInvitations(tx, {
        invitedBy: target.userId,
        organizationId: orgId,
      });
    }
    return updated;
  });
