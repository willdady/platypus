---
name: add-api-endpoint
description: Platypus backend route authorization — which scoping middleware a route takes, middleware order, request validation, reading tenant ids from the scope. Load before adding a route or changing who may call one in apps/backend/src/routes.
---

# Adding New API Endpoints

**Authenticated is not scoped.** `requireAuth` proves who the caller is and nothing about what they may reach. An endpoint carrying only `requireAuth` is reachable by any logged-in user against any tenant's data. Scope is a separate, mandatory decision, taken per route.

## Composing a route

Mount the module at a path that carries the tenancy (`/organizations/:orgId/workspaces/:workspaceId/agents`), so the middleware reads the ids from it.

Each route takes authenticate, scope, validate, handle, in that order, as arguments to the route rather than a blanket `.use("*")`: two routes in one file rarely deserve the same access.

```typescript
agent.post(
  "/",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  validate("json", agentCreateSchema),
  async (c) => {
    const data = c.req.valid("json");
    const scope = workspaceScopeOf(c);
    // ...
  },
);
```

Wrap each request schema in `strictRequest(...)` so an unknown key is a 400 rather than silently dropped.

**Done when** every route in the module names its scoping middleware explicitly, and you can say which tenant each one is confined to.

## Choosing the scope

Pick the narrowest that admits the callers you intend:

| Middleware                           | Admits                                                    |
| ------------------------------------ | --------------------------------------------------------- |
| `requireOrgAccess()`                 | any member of the Organization in the path                |
| `requireOrgAccess(["admin"])`        | members holding one of the named Organization roles       |
| `requireWorkspaceAccess`             | callers permitted in the Workspace in the path            |
| `requireWorkspaceOwner`              | the Workspace's Owner                                     |
| `requireWorkspaceConfigAccess(null)` | credential- or reach-bearing Workspace config, admin-only |
| `requireWorkspaceConfigAccess(flag)` | the same, plus the Owner when that Workspace flag is set  |
| `requireSuperAdmin`                  | platform operators only                                   |

An ID the path does not carry is checked in the handler with `resolveOrgMembership` / `userMayUseWorkspace`, never a fresh `organizationMember` query. `userMayUseWorkspace` also passes an Org Admin and a super admin; it does not stand in for `requireWorkspaceOwner`.

Org and Workspace scoping compose: the Workspace check assumes the Org check ran ahead of it. Super admins bypass the Org membership check by design, so a route may legitimately resolve with no Organization to scope to.

## Reading the scope

Take tenant ids for queries from the scope accessors (`workspaceScopeOf`, `orgScopeOf`), never from raw path params: the accessor hands you the scope the middleware already decided, so the query cannot disagree with the authorization. Read the session user and Org membership through `userOf` and `orgMembershipOf`; they throw (a 500) when the middleware is missing from the route.

## Responses

Load the `api-conventions` skill for response bodies and typed errors.
