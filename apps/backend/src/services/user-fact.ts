import { and, desc, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import {
  USER_FACT_MAX_PER_WORKSPACE,
  USER_FACT_TEXT_MAX_LENGTH,
  userFactTextSchema,
  type UserFactAuthor,
} from "@platypus/schemas";
import type { db, Tx } from "../index.ts";
import { userFact as userFactTable } from "../db/schema.ts";
import { oneRow } from "../db/one-row.ts";
import { ConflictError, NotFoundError, ValidationError } from "../errors.ts";
import {
  factsChangedSince,
  findSameFact,
  markSessionMessagesFactsRead,
} from "./memory-fact-changes.ts";
import { lockWorkspace } from "./workspace-lock.ts";

type UserFactDatabase = typeof db;

export type UserFactScope = { workspaceId: string };
export type UserFactWriteScope = UserFactScope & { ownerId: string };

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
  database: UserFactDatabase | Tx,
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
  scope: UserFactWriteScope,
  input: CreateUserFactInput,
): Promise<UserFactRow> {
  const text = normalizeText(input.text);

  return await database.transaction(async (tx) => {
    await lockWorkspace(tx, scope.workspaceId, scope.ownerId);

    const now = new Date();
    const facts = await listUserFacts(tx, scope);
    const same = findSameFact(facts, text);
    if (same?.author === "user") {
      throw new ConflictError("You already have this fact.");
    }
    if (same) {
      return oneRow(
        await tx
          .update(userFactTable)
          .set({ text, author: "user", updatedAt: now })
          .where(scopedFact(same.id, scope))
          .returning(),
      );
    }

    if (facts.length >= USER_FACT_MAX_PER_WORKSPACE) {
      throw new ConflictError(
        `This Workspace already has ${USER_FACT_MAX_PER_WORKSPACE} facts. Delete a fact first.`,
      );
    }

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
  scope: UserFactWriteScope,
  factId: string,
  input: { text: string },
): Promise<UserFactRow> {
  const text = normalizeText(input.text);
  return await database.transaction(async (tx) => {
    await lockWorkspace(tx, scope.workspaceId, scope.ownerId);
    const facts = await listUserFacts(tx, scope);
    if (!facts.some((fact) => fact.id === factId)) {
      throw new NotFoundError("User fact not found");
    }
    const same = findSameFact(
      facts.filter((fact) => fact.id !== factId),
      text,
    );
    if (same) throw new ConflictError("You already have this fact.");
    return oneRow(
      await tx
        .update(userFactTable)
        .set({ text, author: "user", updatedAt: new Date() })
        .where(scopedFact(factId, scope))
        .returning(),
    );
  });
}

export async function deleteUserFact(
  database: UserFactDatabase,
  scope: UserFactWriteScope,
  factId: string,
): Promise<void> {
  await database.transaction(async (tx) => {
    await lockWorkspace(tx, scope.workspaceId, scope.ownerId);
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
    }
  | {
      status: "factsChanged";
      changedFacts: Array<{ id: string; text: string; author: UserFactAuthor }>;
    };

export async function rememberAgentFact(
  database: UserFactDatabase,
  scope: UserFactWriteScope & { agentSessionId: string },
  input: {
    text: string;
    replaceFactId?: string;
    // why: when given, a new fact waits until the Agent has seen what changed since
    seenFacts?: ReadonlyArray<{ id: string; text: string }>;
  },
): Promise<RememberAgentFactOutcome> {
  const text = normalizeText(input.text);

  return await database.transaction(async (tx) => {
    await lockWorkspace(tx, scope.workspaceId, scope.ownerId);
    const now = new Date();

    const facts = await listUserFacts(tx, scope);

    const target = facts.find((fact) => fact.id === input.replaceFactId);
    if (input.replaceFactId !== undefined && !target) {
      return { status: "notFound" };
    }
    if (target?.author === "user") {
      return { status: "userAuthored", fact: target };
    }

    const same = findSameFact(
      facts.filter((fact) => fact.id !== target?.id),
      text,
    );
    if (same && target) {
      await tx.delete(userFactTable).where(scopedFact(target.id, scope));
    }
    if (same?.author === "user") return { status: "saved", fact: same };

    const replaced = same ?? target;
    if (replaced) {
      const updated = oneRow(
        await tx
          .update(userFactTable)
          .set({
            text,
            author: "agent",
            agentSessionId: scope.agentSessionId,
            updatedAt: now,
          })
          .where(scopedFact(replaced.id, scope))
          .returning(),
      );
      return { status: "saved", fact: updated };
    }

    if (facts.length >= USER_FACT_MAX_PER_WORKSPACE) {
      return {
        status: "limit",
        replaceableFacts: facts
          .filter((fact) => fact.author !== "user")
          .map(({ id, text }) => ({ id, text })),
      };
    }

    if (input.seenFacts) {
      const changedFacts = factsChangedSince(facts, input.seenFacts)
        // why: what this Agent saved in this Session is already in its conversation
        .filter(
          (fact) =>
            fact.author !== "agent" ||
            fact.agentSessionId !== scope.agentSessionId,
        )
        .map(({ id, text, author }) => ({ id, text, author }));
      if (changedFacts.length > 0) {
        return { status: "factsChanged", changedFacts };
      }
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
  scope: UserFactWriteScope & { agentSessionId: string },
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
