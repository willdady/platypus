import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { Executor } from "../index.ts";
import {
  agentSessionInbox as agentSessionInboxTable,
  agentSessionMessage as agentSessionMessageTable,
} from "../db/schema.ts";
import { canonicalStorageKeyFromUrl } from "../storage/file-reference.ts";
import type { PlatypusUIMessage } from "../types.ts";
import {
  isSteeringMessagePart,
  steeringEntryIdsFromParts,
  type SteeringMessagePart,
} from "./steering-message-parts.ts";

export { steeringEntryIdsFromParts };

export const markInboxEntriesDelivered = async ({
  database,
  agentSessionId,
  ids,
}: {
  database: Executor;
  agentSessionId: string;
  ids: readonly string[];
}): Promise<void> => {
  if (ids.length === 0) return;
  await database
    .update(agentSessionInboxTable)
    .set({ state: "delivered", updatedAt: new Date() })
    .where(
      and(
        eq(agentSessionInboxTable.agentSessionId, agentSessionId),
        inArray(agentSessionInboxTable.id, [...new Set(ids)]),
        eq(agentSessionInboxTable.state, "waiting"),
      ),
    );
};

// why: a saved part with this entry's id means a crash or another writer already delivered it
export const savedSteeringEntryIds = async ({
  database,
  agentSessionId,
  ids,
}: {
  database: Executor;
  agentSessionId: string;
  ids: readonly string[];
}): Promise<Set<string>> => {
  if (ids.length === 0) return new Set();
  const conditions = ids.map(
    (id) =>
      sql`${agentSessionMessageTable.parts} @> ${JSON.stringify([{ type: "steering-message", id }])}::jsonb`,
  );
  const rows = await database
    .select({ parts: agentSessionMessageTable.parts })
    .from(agentSessionMessageTable)
    .where(
      and(
        eq(agentSessionMessageTable.agentSessionId, agentSessionId),
        or(...conditions),
      ),
    );
  const wanted = new Set(ids);
  const found = new Set<string>();
  for (const row of rows) {
    for (const id of steeringEntryIdsFromParts(row.parts)) {
      if (wanted.has(id)) found.add(id);
    }
  }
  return found;
};

type StoredFilePart = {
  type: "file";
  url: string;
  mediaType?: string;
  filename?: string;
};

const isStoredFilePart = (part: unknown): part is StoredFilePart =>
  typeof part === "object" &&
  part !== null &&
  (part as { type?: unknown }).type === "file" &&
  typeof (part as { url?: unknown }).url === "string" &&
  canonicalStorageKeyFromUrl((part as { url: string }).url) !== undefined;

const rewriteSteeringPart = (
  part: SteeringMessagePart,
  entryParts: unknown,
): SteeringMessagePart => {
  if (!Array.isArray(entryParts)) return part;
  const source = entryParts as readonly unknown[];
  // why: normalization keeps one converted part per Inbox part, so the indices line up
  const parts = part.parts.map((nested, index) => {
    if (
      typeof nested !== "object" ||
      nested === null ||
      (nested as { type?: unknown }).type !== "file"
    ) {
      return nested;
    }
    const entryPart = source[index];
    if (!isStoredFilePart(entryPart)) return nested;
    const { providerReference: _providerReference, ...rest } = nested as {
      providerReference?: unknown;
    };
    return {
      ...rest,
      ...(typeof entryPart.mediaType === "string"
        ? { mediaType: entryPart.mediaType }
        : {}),
      ...(typeof entryPart.filename === "string"
        ? { filename: entryPart.filename }
        : {}),
      url: entryPart.url,
    };
  });
  return { ...part, parts };
};

export const rewriteSteeringPartsForStorage = async ({
  parts,
  agentSessionId,
  database,
}: {
  parts: PlatypusUIMessage["parts"];
  agentSessionId: string;
  database: Executor;
}): Promise<PlatypusUIMessage["parts"]> => {
  if (!Array.isArray(parts)) return parts;
  const ids = steeringEntryIdsFromParts(parts);
  if (ids.length === 0) return parts;

  const entries = await database
    .select({
      id: agentSessionInboxTable.id,
      parts: agentSessionInboxTable.parts,
    })
    .from(agentSessionInboxTable)
    .where(
      and(
        eq(agentSessionInboxTable.agentSessionId, agentSessionId),
        inArray(agentSessionInboxTable.id, [...new Set(ids)]),
      ),
    );
  const entryPartsById = new Map(
    entries.map((entry) => [entry.id, entry.parts]),
  );

  return parts.map((part) => {
    if (!isSteeringMessagePart(part)) return part;
    const entryParts = entryPartsById.get(part.id);
    if (entryParts === undefined) return part;
    return rewriteSteeringPart(
      part,
      entryParts,
    ) as unknown as PlatypusUIMessage["parts"][number];
  });
};
