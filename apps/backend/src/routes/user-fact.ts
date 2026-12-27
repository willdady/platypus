import { Hono } from "hono";
import {
  userFactCreateSchema,
  userFactListSchema,
  userFactSchema,
  userFactUpdateSchema,
} from "@platypus/schemas";
import { db } from "../index.ts";
import {
  requireOrgAccess,
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  userOf,
  workspaceScopeOf,
} from "../middleware/authorization.ts";
import { requireAuth } from "../middleware/authentication.ts";
import { respond } from "../respond.ts";
import {
  createUserFact,
  deleteUserFact,
  listUserFacts,
  updateUserFact,
} from "../services/user-fact.ts";
import type { Variables } from "../server.ts";
import { validate } from "../validate.ts";

const userFacts = new Hono<{ Variables: Variables }>();

const readers = [
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
] as const;
const owner = [...readers, requireWorkspaceOwner] as const;

userFacts.get("/", ...readers, async (c) => {
  const { workspaceId } = workspaceScopeOf(c);
  return respond(c, userFactListSchema, {
    results: await listUserFacts(db, { workspaceId }),
  });
});

userFacts.post(
  "/",
  ...owner,
  validate("json", userFactCreateSchema),
  async (c) => {
    const { workspaceId } = workspaceScopeOf(c);
    const fact = await createUserFact(
      db,
      { workspaceId, ownerId: userOf(c).id },
      { text: c.req.valid("json").text, author: "user" },
    );
    return respond(c, userFactSchema, fact, 201);
  },
);

userFacts.patch(
  "/:factId",
  ...owner,
  validate("json", userFactUpdateSchema),
  async (c) => {
    const { workspaceId } = workspaceScopeOf(c);
    return respond(
      c,
      userFactSchema,
      await updateUserFact(
        db,
        { workspaceId, ownerId: userOf(c).id },
        c.req.param("factId"),
        c.req.valid("json"),
      ),
    );
  },
);

userFacts.delete("/:factId", ...owner, async (c) => {
  const { workspaceId } = workspaceScopeOf(c);
  await deleteUserFact(
    db,
    { workspaceId, ownerId: userOf(c).id },
    c.req.param("factId"),
  );
  return c.json({ message: "User fact deleted" });
});

export { userFacts };
