import { and, eq, ne } from "drizzle-orm";
import type { PlatypusUIMessage } from "../types.ts";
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

type InboxFileScope = {
  orgId: string;
  workspaceId: string;
  agentSessionId: string;
};

export const storedFileKeysFromParts = (parts: unknown): string[] => {
  if (!Array.isArray(parts)) return [];
  const keys = new Set<string>();
  for (const part of parts) {
    if (
      typeof part !== "object" ||
      part === null ||
      (part as { type?: unknown }).type !== "file"
    ) {
      continue;
    }
    const url = (part as { url?: unknown }).url;
    if (typeof url !== "string") continue;
    const key = canonicalStorageKeyFromUrl(url);
    if (key !== undefined) keys.add(key);
  }
  return [...keys];
};

const referencesOf = (partsRows: { parts: unknown }[]): Set<string> => {
  const keys = new Set<string>();
  for (const row of partsRows) {
    for (const key of storedFileKeysFromParts(row.parts)) keys.add(key);
  }
  return keys;
};

// why: the row keeps its parts after removal, so only live rows count as another user of the file
export const deleteUnreferencedStoredFileKeys = async ({
  scope,
  keys,
  database = db,
}: {
  scope: InboxFileScope;
  keys: readonly string[];
  database?: Executor;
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
        .select({ parts: agentSessionInboxTable.parts })
        .from(agentSessionInboxTable)
        .where(
          and(
            eq(agentSessionInboxTable.agentSessionId, scope.agentSessionId),
            ne(agentSessionInboxTable.state, "removed"),
          ),
        ),
    ]);
    referenced = referencesOf([...messages, ...entries]);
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

export const partsHaveDataUrl = (parts: PlatypusUIMessage["parts"]): boolean =>
  parts.some(
    (part) =>
      part.type === "file" &&
      typeof part.url === "string" &&
      part.url.startsWith("data:"),
  );
