import { asc, eq, gt } from "drizzle-orm";
import { db, type Executor } from "../index.ts";
import { storedFileCleanup as storedFileCleanupTable } from "../db/schema.ts";
import { getStorage } from "../storage/index.ts";
import type { StorageBackend } from "../storage/types.ts";
import { logger } from "../logger.ts";

const BATCH_SIZE = 100;

export type StoredFileCleanupOptions = {
  database?: Executor;
  storage?: StorageBackend;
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
      try {
        await storage.deletePrefix(prefix);
      } catch (error) {
        logger.error(
          { error, prefix },
          "Failed to delete stored files for a deleted Chat; will retry",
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
