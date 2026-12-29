import { Hono } from "hono";
import { db } from "../index.ts";
import {
  providerListResponseSchema,
  providerResponseSchema,
} from "@platypus/schemas";
import { requireAuth } from "../middleware/authentication.ts";
import {
  requireOrgAccess,
  requireWorkspaceAccess,
  workspaceScopeOf,
} from "../middleware/authorization.ts";
import { providerReadModel } from "../services/credential-redaction.ts";
import { listScoped, requireScoped } from "../services/scoped-resource.ts";
import { respond } from "../respond.ts";
import type { Variables } from "../server.ts";

const provider = new Hono<{ Variables: Variables }>();

// why: Workspace reads expose only Providers attached to this Workspace, and never credentials
provider.get(
  "/",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  async (c) => {
    const scoped = await listScoped(db, "provider", workspaceScopeOf(c));
    const results = scoped.map(({ row }) =>
      providerReadModel(row, { reveal: false, scope: "organization" }),
    );
    return respond(c, providerListResponseSchema, { results });
  },
);

provider.get(
  "/:providerId",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  async (c) => {
    const providerId = c.req.param("providerId");

    const found = await requireScoped(
      db,
      "provider",
      providerId,
      workspaceScopeOf(c),
    );
    return respond(
      c,
      providerResponseSchema,
      providerReadModel(found.row, { reveal: false, scope: "organization" }),
    );
  },
);

export { provider };
