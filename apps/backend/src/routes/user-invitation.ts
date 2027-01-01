import { Hono } from "hono";
import { db } from "../index.ts";
import {
  invitation as invitationTable,
  organization as organizationTable,
  user as userTable,
} from "../db/schema.ts";
import { eq, and, gt } from "drizzle-orm";
import { requireAuth } from "../middleware/authentication.ts";
import { isSuperAdmin, userOf } from "../middleware/authorization.ts";
import type { Variables } from "../server.ts";
import { acceptInvitationForUser } from "../services/invitation-accept.ts";
import { isInvitationLive } from "../services/invitation-liveness.ts";
import { acceptResultResponse } from "./invitation-accept-response.ts";
import { NotFoundError } from "../errors.ts";

// why: only the invitation's own link shows who it was meant for; a verified email says just that some link was redeemed. The Super Admin already has every Organization.
const userInvitation = new Hono<{ Variables: Variables }>();

const NOT_FOUND_ERROR = "Invitation not found or already processed";

const ownedPendingInvitation = (invitationId: string, email: string) =>
  and(
    eq(invitationTable.id, invitationId),
    eq(invitationTable.email, email),
    eq(invitationTable.status, "pending"),
  );

userInvitation.get("/", requireAuth, async (c) => {
  const user = userOf(c);
  if (!isSuperAdmin(user)) {
    return c.json({ results: [] });
  }
  const now = new Date();

  const results = await db
    .select({
      id: invitationTable.id,
      email: invitationTable.email,
      organizationId: invitationTable.organizationId,
      invitedBy: invitationTable.invitedBy,
      status: invitationTable.status,
      workspaceName: invitationTable.workspaceName,
      expiresAt: invitationTable.expiresAt,
      createdAt: invitationTable.createdAt,
      organizationName: organizationTable.name,
      invitedByName: userTable.name,
    })
    .from(invitationTable)
    .innerJoin(
      organizationTable,
      eq(invitationTable.organizationId, organizationTable.id),
    )
    .leftJoin(userTable, eq(invitationTable.invitedBy, userTable.id))
    .where(
      and(
        eq(invitationTable.email, user.email),
        eq(invitationTable.status, "pending"),
      ),
    );

  const activeResults = results.filter((r) => isInvitationLive(r, now));

  return c.json({ results: activeResults });
});

userInvitation.post("/:invitationId/accept", requireAuth, async (c) => {
  const user = userOf(c);
  const invitationId = c.req.param("invitationId");
  if (!isSuperAdmin(user)) {
    throw new NotFoundError(NOT_FOUND_ERROR);
  }

  const result = await acceptInvitationForUser(invitationId, user);

  return acceptResultResponse(c, result);
});

userInvitation.post("/:invitationId/decline", requireAuth, async (c) => {
  const user = userOf(c);
  const invitationId = c.req.param("invitationId");
  if (!isSuperAdmin(user)) {
    return c.json({ error: NOT_FOUND_ERROR }, 404);
  }

  const [invitation] = await db
    .select()
    .from(invitationTable)
    .where(ownedPendingInvitation(invitationId, user.email))
    .limit(1);

  if (!invitation || !isInvitationLive(invitation)) {
    return c.json({ error: NOT_FOUND_ERROR }, 404);
  }

  const result = await db
    .update(invitationTable)
    .set({ status: "declined" })
    .where(
      and(
        ownedPendingInvitation(invitationId, user.email),
        gt(invitationTable.expiresAt, new Date()),
      ),
    )
    .returning();

  if (result.length === 0) {
    return c.json({ error: NOT_FOUND_ERROR }, 404);
  }

  return c.json({ message: "Invitation declined" });
});

export { userInvitation };
