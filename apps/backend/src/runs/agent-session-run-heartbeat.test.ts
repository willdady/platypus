import { beforeEach, describe, expect, it } from "vitest";
import { db } from "../index.ts";
import { agentSession } from "../db/schema.ts";
import { resetMockDb, seedDb } from "../test-utils.ts";
import {
  agentSessionRunIsLive,
  liveAgentSessionRun,
  notLiveAgentSessionRun,
  RUN_HEARTBEAT_STALE_MS,
} from "./agent-session-run-heartbeat.ts";

const NOW = new Date("2026-01-01T00:00:00Z").getTime();

describe("whether a Session run is live", () => {
  beforeEach(() => {
    resetMockDb();
  });

  it.each([
    ["running, just inside the window", "running", 0, true],
    ["running, just past the window", "running", 1, false],
    ["ended with a fresh heartbeat", "succeeded", 0, false],
  ] as const)(
    "gives rows and queries one answer: %s",
    async (_name, status, pastMs, live) => {
      const runHeartbeatAt = new Date(NOW - RUN_HEARTBEAT_STALE_MS - pastMs);
      seedDb({ agent_session: [{ id: "s1", status, runHeartbeatAt }] });
      const matches = async (where: ReturnType<typeof liveAgentSessionRun>) =>
        (
          await db
            .select({ id: agentSession.id })
            .from(agentSession)
            .where(where)
        ).length === 1;

      expect(agentSessionRunIsLive({ status, runHeartbeatAt }, NOW)).toBe(live);
      expect(await matches(liveAgentSessionRun(NOW))).toBe(live);
      expect(await matches(notLiveAgentSessionRun(NOW))).toBe(!live);
    },
  );
});
