import { describe, it, expect } from "vitest";
import { lastActiveAtOf } from "./agent-session-activity.ts";

describe("lastActiveAtOf", () => {
  const createdAt = new Date("2026-01-01T00:00:00.000Z");
  const lastTurnAt = new Date("2026-01-02T00:00:00.000Z");

  it("uses the last turn time when the Session has run a turn", () => {
    expect(lastActiveAtOf({ lastTurnAt, createdAt })).toBe(lastTurnAt);
  });

  it("falls back to creation time before any turn has run", () => {
    expect(lastActiveAtOf({ lastTurnAt: null, createdAt })).toBe(createdAt);
  });
});
