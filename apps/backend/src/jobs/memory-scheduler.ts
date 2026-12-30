import { processMemoryExtractionBatch } from "../services/memory-extraction.ts";
import { logger } from "../logger.ts";
import { db } from "../index.ts";
import { ADVISORY_LOCK_IDS, withAdvisoryLock } from "../db/advisory-lock.ts";
import { scheduleAligned } from "./scheduler.ts";

export const MEMORY_EXTRACTION_INTERVAL_MS = 5 * 60 * 1000;

export function startMemoryScheduler(): () => void {
  logger.info(
    `Starting memory extraction scheduler (interval: ${MEMORY_EXTRACTION_INTERVAL_MS}ms, wall-clock aligned)`,
  );

  const stop = new AbortController();

  const stopSchedule = scheduleAligned(
    "memory-extraction",
    MEMORY_EXTRACTION_INTERVAL_MS,
    async () => {
      await withAdvisoryLock(
        db.$client,
        ADVISORY_LOCK_IDS.memoryExtraction,
        () => processMemoryExtractionBatch(stop.signal),
        { wait: false },
      );
    },
  );

  return () => {
    stop.abort();
    stopSchedule();
  };
}
