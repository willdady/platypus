import { Hono } from "hono";
import { validate } from "../validate.ts";
import {
  attachmentNeedsResponseSchema,
  blueprintCreateSchema,
  blueprintUpdateSchema,
  blueprintApplySchema,
  blueprintNeedsQuerySchema,
} from "@platypus/schemas";
import { requireAuth } from "../middleware/authentication.ts";
import { orgScopeOf, requireOrgAccess } from "../middleware/authorization.ts";
import { db } from "../index.ts";
import { ValidationError } from "../errors.ts";
import { respond } from "../respond.ts";
import {
  attachmentKey,
  attachmentNeeds,
} from "../services/attachment-needs.ts";
import { isScopedResourceType } from "../services/scoped-resource.ts";
import type { Variables } from "../server.ts";
import {
  applyBlueprint,
  createBlueprint,
  deleteBlueprint,
  getBlueprint,
  listBlueprints,
  updateBlueprint,
} from "../services/blueprint.ts";

const orgBlueprint = new Hono<{ Variables: Variables }>();

orgBlueprint.post(
  "/",
  requireAuth,
  requireOrgAccess(["admin"]),
  validate("json", blueprintCreateSchema),
  async (c) => {
    const { orgId } = orgScopeOf(c);
    return c.json(await createBlueprint(orgId, c.req.valid("json")), 201);
  },
);

orgBlueprint.get("/", requireAuth, requireOrgAccess(["admin"]), async (c) => {
  const { orgId } = orgScopeOf(c);
  return c.json({ results: await listBlueprints(orgId) });
});

orgBlueprint.get(
  "/needs",
  requireAuth,
  requireOrgAccess(["admin"]),
  validate("query", blueprintNeedsQuerySchema),
  async (c) => {
    const { orgId } = orgScopeOf(c);
    const { items } = c.req.valid("query");
    const roots = items
      .split(",")
      .filter(Boolean)
      .map((token) => {
        const parts = token.split(":");
        if (parts.length !== 2) {
          throw new ValidationError("Invalid items query parameter");
        }
        const [resourceType, resourceId] = parts;
        if (!isScopedResourceType(resourceType) || !resourceId) {
          throw new ValidationError("Invalid items query parameter");
        }
        return { resourceType, resourceId };
      });
    const rootKeys = new Set(
      roots.map((root) => attachmentKey(root.resourceType, root.resourceId)),
    );
    const needs = await attachmentNeeds(db, orgId, roots);
    return respond(c, attachmentNeedsResponseSchema, {
      results: needs.filter(
        (need) =>
          !rootKeys.has(attachmentKey(need.resourceType, need.resourceId)),
      ),
    });
  },
);

orgBlueprint.get(
  "/:blueprintId",
  requireAuth,
  requireOrgAccess(["admin"]),
  async (c) => {
    const { orgId } = orgScopeOf(c);
    return c.json(await getBlueprint(c.req.param("blueprintId"), orgId));
  },
);

orgBlueprint.put(
  "/:blueprintId",
  requireAuth,
  requireOrgAccess(["admin"]),
  validate("json", blueprintUpdateSchema),
  async (c) => {
    const { orgId } = orgScopeOf(c);
    const record = await updateBlueprint(
      c.req.param("blueprintId"),
      orgId,
      c.req.valid("json"),
    );
    return c.json(record, 200);
  },
);

orgBlueprint.delete(
  "/:blueprintId",
  requireAuth,
  requireOrgAccess(["admin"]),
  async (c) => {
    const { orgId } = orgScopeOf(c);
    await deleteBlueprint(c.req.param("blueprintId"), orgId);
    return c.json({ message: "Blueprint deleted" });
  },
);

orgBlueprint.post(
  "/:blueprintId/apply",
  requireAuth,
  requireOrgAccess(["admin"]),
  validate("json", blueprintApplySchema),
  async (c) => {
    const { orgId } = orgScopeOf(c);
    const { workspaceId } = c.req.valid("json");
    const result = await applyBlueprint(
      c.req.param("blueprintId"),
      orgId,
      workspaceId,
    );
    return c.json({ workspaceId, ...result }, 200);
  },
);

export { orgBlueprint };
