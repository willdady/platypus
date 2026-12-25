import { and, asc, eq, gt } from "drizzle-orm";
import { db, type Executor } from "../index.ts";
import {
  agentSession as agentSessionTable,
  storedFileCleanup as storedFileCleanupTable,
} from "../db/schema.ts";
import { getStorage } from "../storage/index.ts";
import type { StorageBackend } from "../storage/types.ts";
import { logger } from "../logger.ts";

const BATCH_SIZE = 100;

type StoredFileCleanupOptions = {
  database?: Executor;
  storage?: StorageBackend;
};

const agentSessionInPrefix = (
  prefix: string,
): { workspaceId: string; agentSessionId: string } | null => {
  const parts = prefix.split("/");
  const [organizationId, workspaceId, agentSessionId, trailing] = parts;
  if (
    parts.length !== 4 ||
    trailing !== "" ||
    !organizationId ||
    !workspaceId ||
    !agentSessionId
  ) {
    return null;
  }
  return { workspaceId, agentSessionId };
};

// why: deleting a prefix is idempotent, so a row stays until its storage delete succeeds
export async function drainStoredFileCleanup({
  database = db,
  storage = getStorage(),
}: StoredFileCleanupOptions = {}): Promise<number> {
  let cleaned = 0;
  let cursor: string | undefined;

  for (;;) {
    const pending = await database
      .select({ prefix: storedFileCleanupTable.prefix })
      .from(storedFileCleanupTable)
      .where(
        cursor === undefined
          ? undefined
          : gt(storedFileCleanupTable.prefix, cursor),
      )
      .orderBy(asc(storedFileCleanupTable.prefix))
      .limit(BATCH_SIZE);
    const last = pending[pending.length - 1];
    if (!last) return cleaned;
    cursor = last.prefix;

    for (const { prefix } of pending) {
      const scope = agentSessionInPrefix(prefix);
      const liveAgentSession =
        scope === null
          ? []
          : await database
              .select({ id: agentSessionTable.id })
              .from(agentSessionTable)
              .where(
                and(
                  eq(agentSessionTable.workspaceId, scope.workspaceId),
                  eq(agentSessionTable.id, scope.agentSessionId),
                ),
              )
              .limit(1);
      if (liveAgentSession.length > 0) {
        await database
          .delete(storedFileCleanupTable)
          .where(eq(storedFileCleanupTable.prefix, prefix));
        cleaned += 1;
        continue;
      }

      try {
        await storage.deletePrefix(prefix);
      } catch (error) {
        logger.error(
          { error, prefix },
          "Failed to delete stored files for a deleted Session; will retry",
        );
        continue;
      }
      await database
        .delete(storedFileCleanupTable)
        .where(eq(storedFileCleanupTable.prefix, prefix));
      cleaned += 1;
    }

    if (pending.length < BATCH_SIZE) return cleaned;
  }
}
