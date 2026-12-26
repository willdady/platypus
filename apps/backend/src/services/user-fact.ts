import { and, count, desc, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import {
  USER_FACT_MAX_PER_WORKSPACE,
  USER_FACT_TEXT_MAX_LENGTH,
  userFactTextSchema,
  type UserFactAuthor,
} from "@platypus/schemas";
import type { db, Tx } from "../index.ts";
import {
  userFact as userFactTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import { oneRow } from "../db/one-row.ts";
import { ConflictError, NotFoundError, ValidationError } from "../errors.ts";
import { markSessionMessagesFactsRead } from "./memory-fact-changes.ts";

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
      await markSessionMessagesFactsRead(tx, [fact.agentSessionId], new Date());
    }
  });
}

export type RememberAgentFactOutcome =
  | { status: "saved"; fact: UserFactRow }
  | { status: "userAuthored"; fact: UserFactRow }
  | { status: "notFound" }
  | {
      status: "limit";
      replaceableFacts: Array<{ id: string; text: string }>;
    };

const lockWorkspace = async (
  tx: Tx,
  workspaceId: string,
  ownerId: string,
): Promise<void> => {
  const [workspace] = await tx
    .select({ id: workspaceTable.id, ownerId: workspaceTable.ownerId })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .for("update");
  if (!workspace || workspace.ownerId !== ownerId) {
    throw new NotFoundError("Workspace not found");
  }
};

export async function rememberAgentFact(
  database: UserFactDatabase,
  scope: UserFactCreateScope & { agentSessionId: string },
  input: { text: string; replaceFactId?: string },
): Promise<RememberAgentFactOutcome> {
  const text = normalizeText(input.text);

  return await database.transaction(async (tx) => {
    await lockWorkspace(tx, scope.workspaceId, scope.ownerId);
    const now = new Date();

    if (input.replaceFactId !== undefined) {
      const [fact] = await tx
        .select()
        .from(userFactTable)
        .where(scopedFact(input.replaceFactId, scope))
        .for("update");
      if (!fact) return { status: "notFound" };
      if (fact.author === "user") {
        return { status: "userAuthored", fact };
      }
      const updated = oneRow(
        await tx
          .update(userFactTable)
          .set({
            text,
            author: "agent",
            agentSessionId: scope.agentSessionId,
            updatedAt: now,
          })
          .where(scopedFact(fact.id, scope))
          .returning(),
      );
      return { status: "saved", fact: updated };
    }

    const existing = oneRow(
      await tx
        .select({ count: count() })
        .from(userFactTable)
        .where(eq(userFactTable.workspaceId, scope.workspaceId)),
    );
    if (existing.count >= USER_FACT_MAX_PER_WORKSPACE) {
      const replaceableFacts = await tx
        .select({ id: userFactTable.id, text: userFactTable.text })
        .from(userFactTable)
        .where(
          and(
            eq(userFactTable.workspaceId, scope.workspaceId),
            inArray(userFactTable.author, ["agent", "job"]),
          ),
        )
        .orderBy(desc(userFactTable.updatedAt), desc(userFactTable.id));
      return { status: "limit", replaceableFacts };
    }

    const fact = oneRow(
      await tx
        .insert(userFactTable)
        .values({
          id: nanoid(),
          workspaceId: scope.workspaceId,
          text,
          author: "agent",
          agentSessionId: scope.agentSessionId,
          createdAt: now,
          updatedAt: now,
        })
        .returning(),
    );
    return { status: "saved", fact };
  });
}

export type ForgetAgentFactsOutcome = {
  deleted: Array<{ id: string; text: string }>;
  notDeleted: Array<{ id: string; text: string; reason: string }>;
  notFound: string[];
  otherFacts: Array<{ id: string; text: string; author: UserFactAuthor }>;
};

export const FORGET_USER_FACT_NOT_DELETED_REASON =
  "The User wrote this fact, so an Agent cannot delete it. The User can delete it on the Memory page.";

export async function forgetAgentFacts(
  database: UserFactDatabase,
  scope: UserFactCreateScope & { agentSessionId: string },
  input: { factIds: string[]; terms: string[] },
): Promise<ForgetAgentFactsOutcome> {
  return await database.transaction(async (tx) => {
    await lockWorkspace(tx, scope.workspaceId, scope.ownerId);
    const facts = await tx
      .select()
      .from(userFactTable)
      .where(eq(userFactTable.workspaceId, scope.workspaceId))
      .orderBy(desc(userFactTable.updatedAt), desc(userFactTable.id));
    const factsById = new Map(facts.map((fact) => [fact.id, fact]));

    const seen = new Set<string>();
    const requestedIds: string[] = [];
    for (const id of input.factIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      requestedIds.push(id);
    }

    const deletedFacts: UserFactRow[] = [];
    const notDeleted: ForgetAgentFactsOutcome["notDeleted"] = [];
    const notFound: string[] = [];
    for (const id of requestedIds) {
      const fact = factsById.get(id);
      if (!fact) {
        notFound.push(id);
        continue;
      }
      if (fact.author === "user") {
        notDeleted.push({
          id: fact.id,
          text: fact.text,
          reason: FORGET_USER_FACT_NOT_DELETED_REASON,
        });
        continue;
      }
      deletedFacts.push(fact);
    }

    const now = new Date();
    if (deletedFacts.length > 0) {
      await tx.delete(userFactTable).where(
        and(
          eq(userFactTable.workspaceId, scope.workspaceId),
          inArray(
            userFactTable.id,
            deletedFacts.map((fact) => fact.id),
          ),
        ),
      );
    }

    const sessionIds = new Set<string>([scope.agentSessionId]);
    for (const fact of deletedFacts) {
      if (fact.agentSessionId) sessionIds.add(fact.agentSessionId);
    }
    await markSessionMessagesFactsRead(tx, [...sessionIds], now);

    const terms = input.terms
      .map((term) => term.trim().toLowerCase())
      .filter(Boolean);
    const otherFacts =
      terms.length === 0
        ? []
        : facts
            .filter((fact) => !seen.has(fact.id))
            .filter((fact) => {
              const text = fact.text.toLowerCase();
              return terms.every((term) => text.includes(term));
            })
            .map((fact) => ({
              id: fact.id,
              text: fact.text,
              author: fact.author,
            }));

    return {
      deleted: deletedFacts.map((fact) => ({ id: fact.id, text: fact.text })),
      notDeleted,
      notFound,
      otherFacts,
    };
  });
}
