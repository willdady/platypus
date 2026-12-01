---
name: api-conventions
description: Response-body conventions for the Platypus backend API — the `error` key for failures, the `message` key for 2xx status messages, and when to throw a typed error instead of returning a response. Use when adding or changing a backend route or its tests.
---

# API Response Conventions

## The two keys

`error` carries a failure. `message` carries a 2xx status line for an
operation that has no resource to return.

```typescript
return c.json({ error: "Workspace not found" }, 404);
return c.json({ message: "Board deleted" });
```

Never `message` on a 4xx/5xx — that is the one crossing the codebase does not
make.

A delete or action with nothing to return answers `200 { message }` — never a
bodiless 204, and never `{ success: true }`.

A failure body is `{ error }` and nothing else: no `success`, no detail fields
beside it. Three exceptions, each because a frontend client reads the extra shape:

| Failure                | Body                      | Why                                                |
| ---------------------- | ------------------------- | -------------------------------------------------- |
| Request validation     | 400 `{ error: Issue[] }`  | the form maps each issue's `path` onto its field   |
| Agent promote, blocked | 422 `{ error, blockers }` | the promote dialog lists what to make Shared first |
| `FileValidationError`  | 400 `{ error, files }`    | the write client parses the offending files        |

## Validating a request

Validate with `validate(target, schema)` from `src/validate.ts`, never with
`sValidator` directly — its default failure body adds `success` and echoes the
submitted body back as `data`.

```typescript
kanban.post(
  "/",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  validate("json", kanbanBoardCreateSchema),
  async (c) => {
    const data = c.req.valid("json");
```

## Choosing the verb

`PATCH` applies a partial update: only the fields sent change. `PUT` replaces
the resource whole. A resource has one address and one write verb per
operation — never both `PUT` and `PATCH` for the same update.

## Checking a response

A route whose response has an exported response schema sends it through
`respond(c, schema, value)` from `src/respond.ts` instead of `c.json`. Under
test it parses the value against the schema, so a dropped field fails the
route's test rather than the frontend; production sends the value untouched.
Adoption is partial: the Provider, MCP and Artifact routes are the reference,
and many older routes still `c.json` a value that has a schema.

## The error seam

Eight cross-cutting failures are **thrown**, not returned. A single `onError`
seam maps each to its status and emits the same `{ error }` body, so a domain
rule states its message once instead of once per caller:

| Throw                     | Becomes |
| ------------------------- | ------- |
| `NotFoundError`           | 404     |
| `ValidationError`         | 400     |
| `LockedError`             | 403     |
| `ConflictError`           | 409     |
| `UnsupportedError`        | 501     |
| `UpstreamError`           | 502     |
| `RateLimitError`          | 429     |
| `ServiceUnavailableError` | 503     |

An `HTTPException` under 500 passes through the same seam as
`{ error: message }`.

A Postgres unique violation also maps to 409 — detect it through the shared
helper rather than re-reading the driver's error shape. So does a foreign-key
violation, as a backstop only: a delete guarded by a `restrict` reference
should throw a `ConflictError` naming what still uses the row first.

```typescript
if (!row) throw new NotFoundError("Card not found");
throw new ValidationError("Invalid user assignee");
```

A resource referenced in the request body that isn't in this Organization, or
isn't Shared, is a `NotFoundError` (404) naming what couldn't be used — not a
422, and no extra detail fields beside `error`.

Throwing is what lets one rule serve more than one surface: the Kanban rules
answer both the HTTP routes and the Agent tool set from a single place. Reach
for the seam whenever the failure is one of those eight; a 4xx that only one
route can produce still answers inline with `c.json({ error }, status)`. Both
are current — the seam is not a migration you should finish.

## Test assertions

Assert against the key the response actually uses:

```typescript
expect(body.error).toBe("Invalid user assignee");
expect(await res.json()).toEqual({ message: "Board deleted" });
```

A service test covering a thrown failure asserts the error, not a body:

```typescript
await expect(fn()).rejects.toThrow(NotFoundError);
```
