import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../index.ts", () => ({ db: { $client: {} } }));
vi.mock("../services/memory-extraction.ts", () => ({
  processMemoryExtractionBatch: vi.fn(() => Promise.resolve(undefined)),
}));
vi.mock("../db/advisory-lock.ts", () => ({
  ADVISORY_LOCK_IDS: { memoryExtraction: 1 },
  withAdvisoryLock: async (
    _pool: unknown,
    _lockId: number,
    fn: () => Promise<void>,
  ) => await fn(),
}));

import { mockLogger } from "../test-setup.ts";
import { startMemoryScheduler } from "./memory-scheduler.ts";

describe("memory scheduler", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("ignores MEMORY_EXTRACTION_INTERVAL_MS and runs on its fixed five-minute cadence", () => {
    vi.useFakeTimers();
    vi.stubEnv("MEMORY_EXTRACTION_INTERVAL_MS", "1000");

    const stop = startMemoryScheduler();

    expect(mockLogger.info).toHaveBeenCalledWith(
      "Starting memory extraction scheduler (interval: 300000ms, wall-clock aligned)",
    );
    stop();
  });
});
