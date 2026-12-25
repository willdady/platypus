import { describe, it, expect } from "vitest";
import { activeAgentSessionIdFromPathname } from "./agent-session-list-poll";

describe("activeAgentSessionIdFromPathname", () => {
  it("reads the Session id out of a sessions route", () => {
    expect(
      activeAgentSessionIdFromPathname(
        "/org-1/workspace/ws-1/sessions/c-1",
        "org-1",
        "ws-1",
      ),
    ).toBe("c-1");
  });

  it("ignores trailing segments below the Session", () => {
    expect(
      activeAgentSessionIdFromPathname(
        "/org-1/workspace/ws-1/sessions/c-1/settings",
        "org-1",
        "ws-1",
      ),
    ).toBe("c-1");
  });

  it("returns null off a sessions route", () => {
    expect(
      activeAgentSessionIdFromPathname(
        "/org-1/workspace/ws-1/agents",
        "org-1",
        "ws-1",
      ),
    ).toBeNull();
    expect(
      activeAgentSessionIdFromPathname(
        "/org-1/workspace/ws-1/sessions",
        "org-1",
        "ws-1",
      ),
    ).toBeNull();
  });

  it("returns null for another workspace's Session", () => {
    expect(
      activeAgentSessionIdFromPathname(
        "/org-1/workspace/ws-2/sessions/c-1",
        "org-1",
        "ws-1",
      ),
    ).toBeNull();
  });

  it("tolerates missing route params", () => {
    expect(
      activeAgentSessionIdFromPathname(
        "/org-1/workspace/ws-1/sessions/c-1",
        undefined,
        "ws-1",
      ),
    ).toBeNull();
  });
});
