import { and, eq } from "drizzle-orm";
import { db } from "../index.ts";
import { organizationMember } from "../db/schema.ts";
import { NotFoundError } from "../errors.ts";
import { revokePendingInvitations } from "./invitation-revoke.ts";
import {
  lockOrganizationAsAdmin,
  requireAdminRemains,
} from "./last-admin-guard.ts";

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
    const priorMember =
      role === "member"
        ? await requireAdminRemains(tx, {
            orgId,
            memberId,
            actorUserId,
            loss: "demote",
          })
        : undefined;
    if (role === "admin") {
      await lockOrganizationAsAdmin(tx, { orgId, actorUserId });
    }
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
    if (priorMember?.role === "admin") {
      await revokePendingInvitations(tx, {
        invitedBy: priorMember.userId,
        organizationId: orgId,
      });
    }
    return updated;
  });
