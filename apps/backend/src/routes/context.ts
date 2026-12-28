import { Hono } from "hono";
import { validate } from "../validate.ts";
import { nanoid } from "nanoid";
import { db } from "../index.ts";
import { context as contextTable } from "../db/schema.ts";
import { contextCreateSchema, contextUpdateSchema } from "@platypus/schemas";
import { eq, and } from "drizzle-orm";
import { requireAuth } from "../middleware/authentication.ts";
import { userOf } from "../middleware/authorization.ts";
import type { Variables } from "../server.ts";
import { ConflictError, isUniqueViolation } from "../errors.ts";

const context = new Hono<{ Variables: Variables }>();

context.get("/", requireAuth, async (c) => {
  const user = userOf(c);

  const results = await db
    .select({
      id: contextTable.id,
      userId: contextTable.userId,
      content: contextTable.content,
      createdAt: contextTable.createdAt,
      updatedAt: contextTable.updatedAt,
    })
    .from(contextTable)
    .where(eq(contextTable.userId, user.id));

  return c.json({ results });
});

context.post(
  "/",
  requireAuth,
  validate("json", contextCreateSchema),
  async (c) => {
    const user = userOf(c);
    const data = c.req.valid("json");

    try {
      const record = await db
        .insert(contextTable)
        .values({
          id: nanoid(),
          userId: user.id,
          content: data.content,
        })
        .returning();

      return c.json(record[0], 201);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictError("You already have a context for this scope");
      }
      throw error;
    }
  },
);

context.put(
  "/:contextId",
  requireAuth,
  validate("json", contextUpdateSchema),
  async (c) => {
    const user = userOf(c);
    const contextId = c.req.param("contextId");
    const data = c.req.valid("json");

    const record = await db
      .update(contextTable)
      .set({
        content: data.content,
        updatedAt: new Date(),
      })
      .where(
        and(eq(contextTable.id, contextId), eq(contextTable.userId, user.id)),
      )
      .returning();

    if (record.length === 0) {
      return c.json({ error: "Context not found" }, 404);
    }

    return c.json(record[0]);
  },
);

export { context };
