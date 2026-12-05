---
name: api-conventions
description: Platypus backend route conventions — who may call it (reuse the authorization helpers), response bodies (`error` for failures, `message` for bodiless 2xx), throwing typed errors, PATCH vs PUT. Load before adding or changing any route in apps/backend/src/routes or its tests.
---

# API Conventions

Lint already rejects `message` on a 4xx/5xx, a `success` key, and `c.body(null, 204)`. This covers what it cannot.

## Who may call it

Authorize through `src/middleware/authorization.ts`; never re-query `organizationMember` or Workspace ownership in a route.

| Need                                         | Use                                                                            |
| -------------------------------------------- | ------------------------------------------------------------------------------ |
| An Organization route                        | `requireOrgAccess(roles?)`, then `orgScopeOf(c)` / `orgMembershipOf(c)`        |
| A Workspace route                            | `requireOrgAccess()` then `requireWorkspaceAccess`, then `workspaceScopeOf(c)` |
| Workspace config gated by delegation         | `requireWorkspaceConfigAccess(...)`                                            |
| An ID not in the path (e.g. in a stored key) | `resolveOrgMembership` / `userMayUseWorkspace` in the handler                  |
| Super-admin or Workspace Owner only          | `requireSuperAdmin` / `requireWorkspaceOwner`                                  |

A handler-level check answers absent and refused with the same 404, as `userMayUseWorkspace` does: a 403 would tell a stranger the thing exists.

## Response bodies

`error` carries a failure; `message` carries a 2xx status line for an operation with no resource to return.

```typescript
return c.json({ error: "Workspace not found" }, 404);
return c.json({ message: "Board deleted" });
```

A failure body is `{ error }` and nothing else, except where a frontend client reads the extra shape:

| Failure                | Body                      | Read by                                     |
| ---------------------- | ------------------------- | ------------------------------------------- |
| Request validation     | 400 `{ error: Issue[] }`  | the form, mapping each `path` onto a field  |
| Agent promote, blocked | 422 `{ error, blockers }` | the promote dialog, listing what to share   |
| `FileValidationError`  | 400 `{ error, files }`    | the write client, naming the offending file |

A route whose response has an exported schema sends it through `respond(c, schema, value)` (`src/respond.ts`), so a dropped field fails its test. Provider, MCP and Artifact routes are the reference.

## Throw or return

Failures shared across surfaces are **thrown** as the typed errors in `src/errors.ts`; `mapError` gives each its status and `{ error }` body, so a domain rule states its message once (the Kanban rules serve both the routes and the Agent tool set). A 4xx only one route can produce answers inline with `c.json({ error }, status)`. Both are current; neither is a migration to finish.

- A delete blocked by a `restrict` reference throws `ConflictError` naming what still uses the row.
- A body-referenced resource outside this Organization, or not Shared, is a `NotFoundError` (404) naming what couldn't be used, not a 422.

## Verbs

`PATCH` is a partial update; `PUT` replaces the whole resource. One write verb per operation.

## Tests

Assert `body.error` / `body.message` exactly as sent. A service test of a thrown failure asserts `rejects.toThrow(ErrorClass)`.
