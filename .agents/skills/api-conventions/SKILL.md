---
name: api-conventions
description: Response-body conventions for the Platypus backend API — the `error` key for failures, the `message` key for 2xx status messages, and when to throw a typed error instead of returning a response. Use when adding or changing a backend route or its tests.
---

# API Response Conventions

## The two keys

`error` carries a failure. `message` carries a 2xx status line for an operation that has no resource to return.

```typescript
return c.json({ error: "Workspace not found" }, 404);
return c.json({ message: "Board deleted" });
```

A failure body is `{ error }` and nothing else. Three exceptions, each because a frontend client reads the extra shape:

| Failure                | Body                      | Why                                                |
| ---------------------- | ------------------------- | -------------------------------------------------- |
| Request validation     | 400 `{ error: Issue[] }`  | the form maps each issue's `path` onto its field   |
| Agent promote, blocked | 422 `{ error, blockers }` | the promote dialog lists what to make Shared first |
| `FileValidationError`  | 400 `{ error, files }`    | the write client parses the offending files        |

## Choosing the verb

`PATCH` applies a partial update; `PUT` replaces the resource whole. One write verb per operation, never both for the same update.

## Checking a response

A route whose response has an exported schema sends it through `respond(c, schema, value)` (`src/respond.ts`) instead of `c.json`, so a dropped field fails the route's test. Adoption is partial; Provider, MCP and Artifact routes are the reference.

## The error seam

Cross-cutting failures are **thrown** as the typed errors in `src/errors.ts`; `mapError` turns each into its status and an `{ error }` body, so a domain rule states its message once. Throwing is what lets one rule serve more than one surface: the Kanban rules answer both the HTTP routes and the Agent tool set from one place. A 4xx only one route can produce still answers inline with `c.json({ error }, status)`. Both are current: the seam is not a migration to finish.

A delete guarded by a `restrict` reference throws a `ConflictError` naming what still uses the row; the foreign-key-violation mapping is only a backstop.

A resource referenced in the request body that isn't in this Organization, or isn't Shared, is a `NotFoundError` (404) naming what couldn't be used, not a 422.

## Test assertions

Assert `body.error` / `body.message` exactly as the route sends it. A service test of a thrown failure asserts `rejects.toThrow(ErrorClass)`, not a body.
