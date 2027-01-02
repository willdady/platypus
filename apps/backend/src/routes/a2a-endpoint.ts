import { Hono } from "hono";
import { validate } from "../validate.ts";
import {
  a2aEndpointCreateSchema,
  a2aEndpointUpdateSchema,
  a2aTokenCreateSchema,
} from "@platypus/schemas";
import { requireAuth } from "../middleware/authentication.ts";
import {
  requireOrgAccess,
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  workspaceScopeOf,
} from "../middleware/authorization.ts";
import {
  createA2aEndpoint,
  createA2aToken,
  deleteA2aEndpoint,
  deleteA2aToken,
  getA2aEndpoint,
  listA2aEndpoints,
  updateA2aEndpoint,
} from "../services/a2a-endpoint.ts";
import { regenerateA2aToken } from "../services/a2a-token.ts";
import { ownerWriteScope } from "../scope.ts";
import type { Variables } from "../server.ts";

const a2aEndpoint = new Hono<{ Variables: Variables }>();

const readers = [
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
] as const;
const owner = [...readers, requireWorkspaceOwner] as const;

a2aEndpoint.get("/", ...readers, async (c) => {
  const { workspaceId } = workspaceScopeOf(c);
  return c.json({ results: await listA2aEndpoints(workspaceId) });
});

a2aEndpoint.get("/:endpointId", ...readers, async (c) => {
  const { workspaceId } = workspaceScopeOf(c);
  return c.json(await getA2aEndpoint(workspaceId, c.req.param("endpointId")));
});

a2aEndpoint.post(
  "/",
  ...owner,
  validate("json", a2aEndpointCreateSchema),
  async (c) => {
    const scope = ownerWriteScope(workspaceScopeOf(c));
    return c.json(await createA2aEndpoint(scope, c.req.valid("json")), 201);
  },
);

a2aEndpoint.patch(
  "/:endpointId",
  ...owner,
  validate("json", a2aEndpointUpdateSchema),
  async (c) => {
    const scope = ownerWriteScope(workspaceScopeOf(c));
    return c.json(
      await updateA2aEndpoint(
        scope,
        c.req.param("endpointId"),
        c.req.valid("json"),
      ),
    );
  },
);

a2aEndpoint.delete("/:endpointId", ...owner, async (c) => {
  const { workspaceId } = workspaceScopeOf(c);
  await deleteA2aEndpoint(workspaceId, c.req.param("endpointId"));
  return c.json({ message: "A2A endpoint deleted" });
});

a2aEndpoint.post(
  "/:endpointId/tokens",
  ...owner,
  validate("json", a2aTokenCreateSchema),
  async (c) => {
    const scope = ownerWriteScope(workspaceScopeOf(c));
    return c.json(
      await createA2aToken(
        scope,
        c.req.param("endpointId"),
        c.req.valid("json"),
      ),
      201,
    );
  },
);

a2aEndpoint.delete("/:endpointId/tokens/:tokenId", ...owner, async (c) => {
  const { workspaceId } = workspaceScopeOf(c);
  await deleteA2aToken(
    workspaceId,
    c.req.param("endpointId"),
    c.req.param("tokenId"),
  );
  return c.json({ message: "A2A token deleted" });
});

a2aEndpoint.post(
  "/:endpointId/tokens/:tokenId/regenerate",
  ...owner,
  async (c) => {
    const scope = ownerWriteScope(workspaceScopeOf(c));
    return c.json(
      await regenerateA2aToken(
        scope,
        c.req.param("endpointId"),
        c.req.param("tokenId"),
      ),
    );
  },
);

export { a2aEndpoint };
