import { and, count, desc, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import {
  USER_FACT_MAX_PER_WORKSPACE,
  USER_FACT_TEXT_MAX_LENGTH,
  userFactTextSchema,
  type UserFactAuthor,
} from "@platypus/schemas";
import type { db } from "../index.ts";
import {
  agentSessionMessage as agentSessionMessageTable,
  userFact as userFactTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import { oneRow } from "../db/one-row.ts";
import { ConflictError, NotFoundError, ValidationError } from "../errors.ts";

type UserFactDatabase = typeof db;

export type UserFactScope = { workspaceId: string };
export type UserFactCreateScope = UserFactScope & { ownerId: string };

type UserFactRow = typeof userFactTable.$inferSelect;

const normalizeText = (text: string): string => {
  const parsed = userFactTextSchema.safeParse(text);
  if (!parsed.success) {
    throw new ValidationError(
      `User fact text must be between 1 and ${USER_FACT_TEXT_MAX_LENGTH} characters`,
    );
  }
  return parsed.data;
};

const scopedFact = (factId: string, scope: UserFactScope) =>
  and(
    eq(userFactTable.id, factId),
    eq(userFactTable.workspaceId, scope.workspaceId),
  );

export async function listUserFacts(
  database: UserFactDatabase,
  scope: UserFactScope,
): Promise<UserFactRow[]> {
  return database
    .select()
    .from(userFactTable)
    .where(eq(userFactTable.workspaceId, scope.workspaceId))
    .orderBy(desc(userFactTable.updatedAt), desc(userFactTable.id));
}

export type CreateUserFactInput = {
  text: string;
  author?: UserFactAuthor;
  agentSessionId?: string | null;
};

export async function createUserFact(
  database: UserFactDatabase,
  scope: UserFactCreateScope,
  input: CreateUserFactInput,
): Promise<UserFactRow> {
  const text = normalizeText(input.text);

  return await database.transaction(async (tx) => {
    const [workspace] = await tx
      .select({ id: workspaceTable.id, ownerId: workspaceTable.ownerId })
      .from(workspaceTable)
      .where(eq(workspaceTable.id, scope.workspaceId))
      .for("update");
    if (!workspace || workspace.ownerId !== scope.ownerId) {
      throw new NotFoundError("Workspace not found");
    }

    const existing = oneRow(
      await tx
        .select({ count: count() })
        .from(userFactTable)
        .where(eq(userFactTable.workspaceId, scope.workspaceId)),
    );
    if (existing.count >= USER_FACT_MAX_PER_WORKSPACE) {
      throw new ConflictError(
        `This Workspace already has ${USER_FACT_MAX_PER_WORKSPACE} facts. Delete a fact first.`,
      );
    }

    const now = new Date();
    return oneRow(
      await tx
        .insert(userFactTable)
        .values({
          id: nanoid(),
          workspaceId: scope.workspaceId,
          text,
          author: input.author ?? "user",
          agentSessionId: input.agentSessionId ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .returning(),
    );
  });
}

export async function updateUserFact(
  database: UserFactDatabase,
  scope: UserFactScope,
  factId: string,
  input: { text: string },
): Promise<UserFactRow> {
  const text = normalizeText(input.text);
  const [fact] = await database.transaction(async (tx) => {
    await tx
      .select({ id: workspaceTable.id })
      .from(workspaceTable)
      .where(eq(workspaceTable.id, scope.workspaceId))
      .for("update");
    return await tx
      .update(userFactTable)
      .set({ text, author: "user", updatedAt: new Date() })
      .where(scopedFact(factId, scope))
      .returning();
  });
  if (!fact) throw new NotFoundError("User fact not found");
  return fact;
}

export async function deleteUserFact(
  database: UserFactDatabase,
  scope: UserFactScope,
  factId: string,
): Promise<void> {
  await database.transaction(async (tx) => {
    await tx
      .select({ id: workspaceTable.id })
      .from(workspaceTable)
      .where(eq(workspaceTable.id, scope.workspaceId))
      .for("update");
    const [fact] = await tx
      .delete(userFactTable)
      .where(scopedFact(factId, scope))
      .returning({
        id: userFactTable.id,
        agentSessionId: userFactTable.agentSessionId,
      });
    if (!fact) throw new NotFoundError("User fact not found");
    if (fact.agentSessionId) {
      await tx
        .update(agentSessionMessageTable)
        .set({ memoryFactsReadAt: new Date() })
        .where(
          eq(agentSessionMessageTable.agentSessionId, fact.agentSessionId),
        );
    }
  });
}
