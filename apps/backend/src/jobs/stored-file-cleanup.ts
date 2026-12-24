import { db } from "../index.ts";
import { ADVISORY_LOCK_IDS, withAdvisoryLock } from "../db/advisory-lock.ts";
import { env } from "../env.ts";
import { logger } from "../logger.ts";
import { drainStoredFileCleanup } from "../services/stored-file-cleanup.ts";
import { scheduleAligned } from "./scheduler.ts";

const runCleanup = async (): Promise<void> => {
  try {
    await withAdvisoryLock(
      db.$client,
      ADVISORY_LOCK_IDS.storedFileCleanup,
      () => drainStoredFileCleanup(),
      { wait: false },
    );
  } catch (error) {
    logger.error({ error }, "Stored file cleanup failed; will retry");
  }
};

export function startStoredFileCleanup(): () => void {
  // why: a pending cleanup must not hold up boot, but an operator expects it to begin straight away
  void runCleanup();
  return scheduleAligned(
    "stored-file-cleanup",
    env().SCHEDULE_SCHEDULER_INTERVAL_MS,
    runCleanup,
  );
}
