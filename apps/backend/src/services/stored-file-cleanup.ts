import { asc, eq } from "drizzle-orm";
import { db, type Executor } from "../index.ts";
import { storedFileCleanup as storedFileCleanupTable } from "../db/schema.ts";
import { getStorage } from "../storage/index.ts";
import type { StorageBackend } from "../storage/types.ts";
import { logger } from "../logger.ts";

const BATCH_SIZE = 100;

export type StoredFileCleanupOptions = {
  database?: Executor;
  storage?: StorageBackend;
  batchSize?: number;
};

// why: deleting a prefix is idempotent, so a row stays until its storage delete succeeds
export async function drainStoredFileCleanup({
  database = db,
  storage = getStorage(),
  batchSize = BATCH_SIZE,
}: StoredFileCleanupOptions = {}): Promise<number> {
  let cleaned = 0;

  for (;;) {
    const pending = await database
      .select({ prefix: storedFileCleanupTable.prefix })
      .from(storedFileCleanupTable)
      .orderBy(
        asc(storedFileCleanupTable.createdAt),
        asc(storedFileCleanupTable.prefix),
      )
      .limit(batchSize);
    if (pending.length === 0) return cleaned;

    let failed = false;
    for (const { prefix } of pending) {
      try {
        await storage.deletePrefix(prefix);
      } catch (error) {
        failed = true;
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

    if (failed || pending.length < batchSize) return cleaned;
  }
}
