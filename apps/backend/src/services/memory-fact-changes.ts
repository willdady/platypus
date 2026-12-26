import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { USER_FACT_MAX_PER_WORKSPACE } from "@platypus/schemas";
import type { Tx } from "../index.ts";
import {
  agentSessionMessage as agentSessionMessageTable,
  userFact as userFactTable,
} from "../db/schema.ts";
import type { FactChange } from "./memory-reply.ts";

type FactText = Pick<typeof userFactTable.$inferSelect, "id" | "text">;
type AuthoredFact = FactText &
  Pick<typeof userFactTable.$inferSelect, "author">;

// why: only sentence punctuation goes, so "C" and "C++", or "3.5" and "35", stay different
const comparableText = (text: string): string =>
  text
    .toLowerCase()
    .replace(/['"‘’“”]/g, "")
    .replace(/[.,;:!?]+(?=\s|$)/g, "")
    .replace(/\s+/g, " ")
    .trim();

// why: one the User wrote comes first, since it must stay as written
export const findSameFact = <Fact extends AuthoredFact>(
  facts: Fact[],
  text: string,
): Fact | undefined => {
  const wanted = comparableText(text);
  const same = facts.filter((fact) => comparableText(fact.text) === wanted);
  return same.find((fact) => fact.author === "user") ?? same[0];
};

export const factsChangedSince = <Fact extends FactText>(
  facts: Fact[],
  seen: readonly FactText[],
): Fact[] => {
  const seenText = new Map(seen.map((fact) => [fact.id, fact.text]));
  return facts.filter((fact) => seenText.get(fact.id) !== fact.text);
};

export type ApplyFactChangesResult = {
  dropped: number;
};

export const applyFactChanges = async (
  tx: Tx,
  input: {
    workspaceId: string;
    agentSessionId: string;
    now: Date;
    changes: FactChange[];
  },
): Promise<ApplyFactChangesResult> => {
  const { workspaceId, agentSessionId, now, changes } = input;
  const result: ApplyFactChangesResult = { dropped: 0 };
  if (changes.length === 0) return result;

  const facts = await tx
    .select({
      id: userFactTable.id,
      author: userFactTable.author,
      text: userFactTable.text,
    })
    .from(userFactTable)
    .where(eq(userFactTable.workspaceId, workspaceId));
  const factsById = new Map(facts.map((fact) => [fact.id, fact]));
  const scopedFact = (id: string) =>
    and(eq(userFactTable.id, id), eq(userFactTable.workspaceId, workspaceId));

  for (const change of changes) {
    if (change.op !== "remove") continue;
    const fact = factsById.get(change.id);
    if (!fact || fact.author === "user") {
      result.dropped++;
      continue;
    }
    await tx.delete(userFactTable).where(scopedFact(change.id));
    factsById.delete(change.id);
  }

  for (const change of changes) {
    if (change.op !== "update") continue;
    const fact = factsById.get(change.id);
    if (!fact || fact.author === "user") {
      result.dropped++;
      continue;
    }
    const others = [...factsById.values()].filter(({ id }) => id !== fact.id);
    if (findSameFact(others, change.text)) {
      await tx.delete(userFactTable).where(scopedFact(change.id));
      factsById.delete(change.id);
      continue;
    }
    await tx
      .update(userFactTable)
      .set({
        text: change.text,
        author: "job",
        agentSessionId,
        updatedAt: now,
      })
      .where(scopedFact(change.id));
    factsById.set(change.id, {
      ...fact,
      author: "job",
      text: change.text,
    });
  }

  for (const change of changes) {
    if (change.op !== "add") continue;
    if (factsById.size >= USER_FACT_MAX_PER_WORKSPACE) continue;
    if (findSameFact([...factsById.values()], change.text)) continue;
    const id = nanoid();
    await tx.insert(userFactTable).values({
      id,
      workspaceId,
      text: change.text,
      author: "job",
      agentSessionId,
      createdAt: now,
      updatedAt: now,
    });
    factsById.set(id, { id, author: "job", text: change.text });
  }

  return result;
};

export const someMessagesHaveFactsRead = async (
  tx: Tx,
  agentSessionId: string,
  messageIds: string[],
): Promise<boolean> => {
  if (messageIds.length === 0) return false;
  const [row] = await tx
    .select({ id: agentSessionMessageTable.id })
    .from(agentSessionMessageTable)
    .where(
      and(
        eq(agentSessionMessageTable.agentSessionId, agentSessionId),
        inArray(agentSessionMessageTable.id, messageIds),
        isNotNull(agentSessionMessageTable.memoryFactsReadAt),
      ),
    )
    .limit(1);
  return row !== undefined;
};

export const markMessagesFactsRead = async (
  tx: Tx,
  agentSessionId: string,
  messageIds: string[],
  now: Date,
): Promise<void> => {
  if (messageIds.length === 0) return;
  await tx
    .update(agentSessionMessageTable)
    .set({ memoryFactsReadAt: now })
    .where(
      and(
        eq(agentSessionMessageTable.agentSessionId, agentSessionId),
        inArray(agentSessionMessageTable.id, messageIds),
        isNull(agentSessionMessageTable.memoryFactsReadAt),
      ),
    );
};

export const markSessionMessagesFactsRead = async (
  tx: Tx,
  agentSessionIds: string[],
  now: Date,
): Promise<void> => {
  if (agentSessionIds.length === 0) return;
  await tx
    .update(agentSessionMessageTable)
    .set({ memoryFactsReadAt: now })
    .where(inArray(agentSessionMessageTable.agentSessionId, agentSessionIds));
};
