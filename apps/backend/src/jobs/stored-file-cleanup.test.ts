import { describe, it, expect, afterEach, vi } from "vitest";

const { holder } = vi.hoisted(() => ({
  holder: {
    drain: vi.fn(),
    lockCalls: [] as {
      lockId: number;
      wait: boolean;
    }[],
  },
}));

vi.mock("../index.ts", () => ({
  db: { $client: {} },
}));
vi.mock("../db/advisory-lock.ts", () => ({
  ADVISORY_LOCK_IDS: { storedFileCleanup: 564738291 },
  withAdvisoryLock: async (
    _pool: unknown,
    lockId: number,
    fn: () => Promise<void>,
    options: { wait: boolean },
  ) => {
    holder.lockCalls.push({ lockId, wait: options.wait });
    return fn();
  },
}));
vi.mock("../services/stored-file-cleanup.ts", () => ({
  drainStoredFileCleanup: holder.drain,
}));

import { mockLogger } from "../test-setup.ts";
import { startStoredFileCleanup } from "./stored-file-cleanup.ts";

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("stored file cleanup job", () => {
  it("starts cleanup immediately without waiting and takes the lock without waiting", async () => {
    let finish!: () => void;
    holder.drain.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );

    const stop = startStoredFileCleanup();

    expect(holder.drain).toHaveBeenCalledTimes(1);
    expect(holder.lockCalls).toEqual([{ lockId: 564738291, wait: false }]);

    finish();
    await Promise.resolve();
    stop();
  });

  it("logs a failed cleanup and retries on the scheduler tick", async () => {
    vi.useFakeTimers();
    vi.stubEnv("SCHEDULE_SCHEDULER_INTERVAL_MS", "5000");
    vi.setSystemTime(new Date("2026-08-31T08:59:59.000Z"));
    holder.drain
      .mockRejectedValueOnce(new Error("storage unavailable"))
      .mockResolvedValue(1);

    const stop = startStoredFileCleanup();
    await vi.advanceTimersByTimeAsync(0);

    expect(holder.drain).toHaveBeenCalledTimes(1);
    expect(mockLogger.error).toHaveBeenCalledWith(
      { error: expect.any(Error) as unknown },
      expect.stringContaining("Stored file cleanup failed"),
    );

    await vi.advanceTimersByTimeAsync(1_000);
    expect(holder.drain).toHaveBeenCalledTimes(2);
    stop();
  });
});
