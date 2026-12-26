import { eq } from "drizzle-orm";
import { db, type Executor } from "../index.ts";
import {
  agentSessionInbox as agentSessionInboxTable,
  agentSessionMessage as agentSessionMessageTable,
} from "../db/schema.ts";
import { getStorage } from "../storage/index.ts";
import { canonicalStorageKeyFromUrl } from "../storage/file-reference.ts";
import {
  agentSessionStorageKeyPrefix,
  isValidStorageKey,
  reducedImageStorageKey,
} from "../storage/keys.ts";
import { logger } from "../logger.ts";
import { isSteeringMessagePart } from "./steering-message-parts.ts";

type InboxFileScope = {
  orgId: string;
  workspaceId: string;
  agentSessionId: string;
};

export const storedFileKeysFromParts = (parts: unknown): string[] => {
  const keys = new Set<string>();
  const visit = (value: unknown): void => {
    if (!Array.isArray(value)) return;
    for (const part of value) {
      if (typeof part !== "object" || part === null) continue;
      if (isSteeringMessagePart(part)) {
        visit(part.parts);
        continue;
      }
      if ((part as { type?: unknown }).type !== "file") continue;
      const url = (part as { url?: unknown }).url;
      if (typeof url !== "string") continue;
      const key = canonicalStorageKeyFromUrl(url);
      if (key !== undefined) keys.add(key);
    }
  };
  visit(parts);
  return [...keys];
};

const referencesOf = (partsRows: { parts: unknown }[]): Set<string> => {
  const keys = new Set<string>();
  for (const row of partsRows) {
    for (const key of storedFileKeysFromParts(row.parts)) keys.add(key);
  }
  return keys;
};

// why: a stopped entry keeps its parts and files, so only the removed entry itself is ignored
export const deleteUnreferencedStoredFileKeys = async ({
  scope,
  keys,
  database = db,
  ignoreEntryIds = new Set(),
}: {
  scope: InboxFileScope;
  keys: readonly string[];
  database?: Executor;
  ignoreEntryIds?: ReadonlySet<string>;
}): Promise<void> => {
  const prefix = agentSessionStorageKeyPrefix(scope);
  const candidates = [
    ...new Set(
      keys.filter((key) => key.startsWith(prefix) && isValidStorageKey(key)),
    ),
  ];
  if (candidates.length === 0) return;

  let referenced: Set<string>;
  try {
    const [messages, entries] = await Promise.all([
      database
        .select({ parts: agentSessionMessageTable.parts })
        .from(agentSessionMessageTable)
        .where(
          eq(agentSessionMessageTable.agentSessionId, scope.agentSessionId),
        ),
      database
        .select({
          id: agentSessionInboxTable.id,
          parts: agentSessionInboxTable.parts,
        })
        .from(agentSessionInboxTable)
        .where(eq(agentSessionInboxTable.agentSessionId, scope.agentSessionId)),
    ]);
    referenced = referencesOf([
      ...messages,
      ...entries
        .filter((entry) => !ignoreEntryIds.has(entry.id))
        .map(({ parts }) => ({ parts })),
    ]);
  } catch (error) {
    logger.error(
      { error, agentSessionId: scope.agentSessionId },
      "Failed to check stored file references; keeping the files",
    );
    return;
  }

  const storage = getStorage();
  await Promise.all(
    candidates
      .filter((key) => !referenced.has(key))
      .map(async (key) => {
        try {
          await storage.delete(key);
          await storage.delete(reducedImageStorageKey(key));
        } catch (error) {
          logger.error(
            { error, agentSessionId: scope.agentSessionId, key },
            "Failed to delete an Inbox entry's stored file",
          );
        }
      }),
  );
};

export const partsHaveDataUrl = (parts: unknown): boolean => {
  if (!Array.isArray(parts)) return false;
  return parts.some((part) => {
    if (isSteeringMessagePart(part)) return partsHaveDataUrl(part.parts);
    return (
      typeof part === "object" &&
      part !== null &&
      (part as { type?: unknown }).type === "file" &&
      typeof (part as { url?: unknown }).url === "string" &&
      (part as { url: string }).url.startsWith("data:")
    );
  });
};
