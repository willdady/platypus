import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { orgAttachmentListQuerySchema } from "@platypus/schemas";
import { db } from "../index.ts";
import {
  attachment as attachmentTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import { requireAuth } from "../middleware/authentication.ts";
import { orgScopeOf, requireOrgAccess } from "../middleware/authorization.ts";
import { validate } from "../validate.ts";
import { missingNeedsByWorkspace } from "../services/attachment-needs.ts";
import type { Variables } from "../server.ts";

const orgAttachment = new Hono<{ Variables: Variables }>();

orgAttachment.get(
  "/",
  requireAuth,
  requireOrgAccess(["admin"]),
  validate("query", orgAttachmentListQuerySchema),
  async (c) => {
    const { orgId } = orgScopeOf(c);
    const { resourceType, resourceId, includeMissing } = c.req.valid("query");

    const rows = await db
      .select({
        workspaceId: attachmentTable.workspaceId,
        workspaceName: workspaceTable.name,
        createdAt: attachmentTable.createdAt,
      })
      .from(attachmentTable)
      .innerJoin(
        workspaceTable,
        eq(workspaceTable.id, attachmentTable.workspaceId),
      )
      .where(
        and(
          eq(attachmentTable.resourceType, resourceType),
          eq(attachmentTable.resourceId, resourceId),
          eq(workspaceTable.organizationId, orgId),
        ),
      );

    if (includeMissing !== "true" || resourceType !== "agent") {
      return c.json({ results: rows });
    }
    const missingByWorkspace = await missingNeedsByWorkspace(
      db,
      orgId,
      rows.map((row) => row.workspaceId),
      { resourceType, resourceId },
    );
    return c.json({
      results: rows.map((row) => ({
        ...row,
        missing: missingByWorkspace.get(row.workspaceId) ?? [],
      })),
    });
  },
);

export { orgAttachment };
