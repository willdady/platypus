import { afterEach, describe, expect, it, vi } from "vitest";
import { mockLogger } from "./test-setup.ts";

const removed = [
  "MEMORY_EXTRACTION_INTERVAL_MS",
  "SCHEDULE_SCHEDULER_INTERVAL_MS",
  "TRIGGER_BREAKER_WINDOW_SECONDS",
  "TRIGGER_BREAKER_SUPPRESSED_RUNS_TO_KEEP",
  "INBOUND_TRIGGER_MAX_BODY_BYTES",
  "A2A_MAX_BODY_BYTES",
  "A2A_MAX_CONCURRENT_STREAMS",
];

describe("boot environment", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each(removed)("warns once about %s and keeps booting", async (name) => {
    vi.stubEnv(name, "not-a-number");
    vi.resetModules();

    await expect(import("./boot-env.ts")).resolves.toBeDefined();

    expect(mockLogger.warn).toHaveBeenCalledTimes(1);
    const [, message] = mockLogger.warn.mock.calls[0] as unknown as [
      Record<string, unknown>,
      string,
    ];
    expect(message).toContain(name);
  });

  it("does not warn when every removed variable is unset or empty", async () => {
    for (const name of removed) vi.stubEnv(name, "   ");
    vi.resetModules();

    await import("./boot-env.ts");

    expect(mockLogger.warn).not.toHaveBeenCalled();
  });
});
