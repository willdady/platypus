import { Hono } from "hono";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { ownWorkspaceListSchema } from "@platypus/schemas";
import { db } from "../index.ts";
import {
  organization as organizationTable,
  organizationMember,
  workspace as workspaceTable,
} from "../db/schema.ts";
import { requireAuth } from "../middleware/authentication.ts";
import { isSuperAdmin, userOf } from "../middleware/authorization.ts";
import { respond } from "../respond.ts";
import type { Variables } from "../server.ts";

const userWorkspace = new Hono<{ Variables: Variables }>();

userWorkspace.get("/", requireAuth, async (c) => {
  const user = userOf(c);

  const filters = [eq(workspaceTable.ownerId, user.id)];
  if (!isSuperAdmin(user)) {
    filters.push(isNotNull(organizationMember.id));
  }

  const results = await db
    .select({
      id: workspaceTable.id,
      name: workspaceTable.name,
      organizationId: workspaceTable.organizationId,
      organizationName: organizationTable.name,
    })
    .from(workspaceTable)
    .innerJoin(
      organizationTable,
      eq(workspaceTable.organizationId, organizationTable.id),
    )
    .leftJoin(
      organizationMember,
      and(
        eq(organizationMember.organizationId, workspaceTable.organizationId),
        eq(organizationMember.userId, user.id),
      ),
    )
    .where(and(...filters))
    .orderBy(asc(organizationTable.name), asc(workspaceTable.name));

  return respond(c, ownWorkspaceListSchema, { results });
});

export { userWorkspace };
