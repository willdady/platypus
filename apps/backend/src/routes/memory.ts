import { Hono } from "hono";
import { db } from "../index.ts";
import {
  requireOrgAccess,
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  userOf,
  workspaceScopeOf,
} from "../middleware/authorization.ts";
import { requireAuth } from "../middleware/authentication.ts";
import { deleteAllMemory } from "../services/memory-delete.ts";
import type { Variables } from "../server.ts";

const memory = new Hono<{ Variables: Variables }>();

memory.delete(
  "/",
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  async (c) => {
    const { workspaceId } = workspaceScopeOf(c);
    await deleteAllMemory(db, {
      workspaceId,
      ownerId: userOf(c).id,
    });
    return c.json({ message: "Memory deleted" });
  },
);

export { memory };
