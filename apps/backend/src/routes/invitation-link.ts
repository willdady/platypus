import { Hono } from "hono";
import { validate } from "../validate.ts";
import { db } from "../index.ts";
import {
  invitation as invitationTable,
  organization as organizationTable,
  user as userTable,
} from "../db/schema.ts";
import { eq } from "drizzle-orm";
import { auth } from "../auth.ts";
import { requireAuth } from "../middleware/authentication.ts";
import { userOf } from "../middleware/authorization.ts";
import { acceptInvitationForUser } from "../services/invitation-accept.ts";
import { NotFoundError } from "../errors.ts";
import { acceptResultResponse } from "./invitation-accept-response.ts";
import { invitationRedemptionRegisterSchema } from "@platypus/schemas";
import type { Variables } from "../server.ts";

const invitationLink = new Hono<{ Variables: Variables }>();

const INVALID_LINK_ERROR = "This invitation link is not valid";

const INVITATION_NO_LONGER_VALID_ERROR =
  "This invitation is no longer valid. Ask whoever invited you to send a new one.";

const USER_ALREADY_EXISTS_CODE = "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL";

interface ValidInvitationLink {
  id: string;
  email: string;
  organizationId: string;
  organizationName: string;
}

async function resolveValidInvitationByToken(
  token: string,
): Promise<ValidInvitationLink | null> {
  const now = new Date();

  const rows = await db
    .select({
      id: invitationTable.id,
      email: invitationTable.email,
      organizationId: invitationTable.organizationId,
      status: invitationTable.status,
      expiresAt: invitationTable.expiresAt,
      organizationName: organizationTable.name,
    })
    .from(invitationTable)
    .innerJoin(
      organizationTable,
      eq(invitationTable.organizationId, organizationTable.id),
    )
    .where(eq(invitationTable.token, token))
    .limit(1);

  const row = rows[0];
  const isValid =
    row !== undefined &&
    row.status === "pending" &&
    new Date(row.expiresAt) > now;

  return isValid
    ? {
        id: row.id,
        email: row.email,
        organizationId: row.organizationId,
        organizationName: row.organizationName,
      }
    : null;
}

invitationLink.get("/:token", async (c) => {
  const resolved = await resolveValidInvitationByToken(c.req.param("token"));

  if (!resolved) {
    return c.json({ error: INVALID_LINK_ERROR }, 404);
  }

  return c.json({
    email: resolved.email,
    organizationName: resolved.organizationName,
  });
});

invitationLink.post(
  "/:token/register",
  validate("json", invitationRedemptionRegisterSchema),
  async (c) => {
    const token = c.req.param("token");
    const { name, password } = c.req.valid("json");

    const resolved = await resolveValidInvitationByToken(token);
    if (!resolved) {
      return c.json({ error: INVALID_LINK_ERROR }, 404);
    }

    let userId: string;
    try {
      const created = await auth.api.createUser({
        body: {
          email: resolved.email,
          password,
          name,
          data: { emailVerified: true },
        },
      });
      userId = created.user.id;
    } catch (error) {
      const e = error as { status?: string; body?: { code?: string } };
      if (
        e.status === "BAD_REQUEST" &&
        e.body?.code === USER_ALREADY_EXISTS_CODE
      ) {
        return c.json(
          {
            error:
              "An account already exists for this email address. Sign in instead.",
          },
          409,
        );
      }
      throw error;
    }

    let result: Awaited<ReturnType<typeof acceptInvitationForUser>> | undefined;
    let failure: Error | undefined;
    try {
      result = await acceptInvitationForUser(resolved.id, {
        id: userId,
        name,
        email: resolved.email,
      });
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
    }

    if (!result || result.outcome === "expired") {
      // why: the account was just created and owns nothing; leave none behind when the invitation is refused
      await db.delete(userTable).where(eq(userTable.id, userId));
      if (failure && !(failure instanceof NotFoundError)) throw failure;
      return c.json({ error: INVITATION_NO_LONGER_VALID_ERROR }, 410);
    }

    const signIn = await auth.api.signInEmail({
      body: { email: resolved.email, password },
      asResponse: true,
    });
    for (const cookie of signIn.headers.getSetCookie()) {
      c.header("set-cookie", cookie, { append: true });
    }

    return acceptResultResponse(c, result);
  },
);

invitationLink.post("/:token/accept", requireAuth, async (c) => {
  const token = c.req.param("token");
  const user = userOf(c);

  const resolved = await resolveValidInvitationByToken(token);
  if (!resolved) {
    return c.json({ error: INVALID_LINK_ERROR }, 404);
  }

  if (resolved.email !== user.email) {
    return c.json(
      { error: "This invitation is for a different email address" },
      403,
    );
  }

  if (!user.emailVerified) {
    await db
      .update(userTable)
      .set({ emailVerified: true })
      .where(eq(userTable.id, user.id));
  }

  const result = await acceptInvitationForUser(resolved.id, user);

  return acceptResultResponse(c, result);
});

export { invitationLink };
