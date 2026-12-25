import { describe, it, expect } from "vitest";
import {
  AGENT_SESSION_LIST_POLL_INTERVAL_MS,
  MISSING_AGENT_SESSION_WATCH_MS,
  activeAgentSessionIdFromPathname,
  agentSessionListPoll,
  type ListedAgentSession,
  type WatchedAgentSession,
} from "./agent-session-list-poll";

const NOW = Date.parse("2026-09-19T10:00:00.000Z");

function agentSession(
  over: Partial<ListedAgentSession> = {},
): ListedAgentSession {
  return {
    id: "agent-session-1",
    status: "succeeded",
    ...over,
  };
}

function poll(
  over: Partial<Parameters<typeof agentSessionListPoll>[0]> = {},
): ReturnType<typeof agentSessionListPoll> {
  return agentSessionListPoll({
    watched: [],
    listed: [],
    activeAgentSessionId: null,
    now: NOW,
    ...over,
  });
}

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

describe("agentSessionListPoll: what is being waited for", () => {
  it("starts watching an active Session the list does not have", () => {
    expect(poll({ activeAgentSessionId: "c-1" }).watched).toEqual([
      { id: "c-1", since: NOW },
    ]);
  });

  it("does not watch an active Session the list already has", () => {
    expect(
      poll({
        listed: [agentSession({ id: "c-1" })],
        activeAgentSessionId: "c-1",
      }).watched,
    ).toEqual([]);
  });

  it("keeps watching a Session after the user navigates away from it", () => {
    const watched: WatchedAgentSession[] = [{ id: "c-1", since: NOW - 1_000 }];
    expect(
      poll({
        watched,
        listed: [agentSession({ id: "c-2" })],
        activeAgentSessionId: "c-2",
      }).watched,
    ).toEqual(watched);
  });

  it("stops watching a Session once it lands in the list", () => {
    expect(
      poll({
        watched: [{ id: "c-1", since: NOW - 1_000 }],
        listed: [agentSession({ id: "c-1" }), agentSession({ id: "c-2" })],
        activeAgentSessionId: "c-2",
      }).watched,
    ).toEqual([]);
  });

  it("gives up on a Session that never appears", () => {
    expect(
      poll({
        watched: [
          { id: "c-1", since: NOW - MISSING_AGENT_SESSION_WATCH_MS - 1 },
        ],
        activeAgentSessionId: null,
      }).watched,
    ).toEqual([]);
  });

  it("does not renew an exhausted watch just because that Session is on screen", () => {
    const exhausted = {
      id: "c-1",
      since: NOW - MISSING_AGENT_SESSION_WATCH_MS - 1,
    };
    const { watched, intervalMs } = poll({
      watched: [exhausted],
      activeAgentSessionId: "c-1",
    });
    expect(watched).toEqual([exhausted]);
    expect(intervalMs).toBe(0);
  });
});

describe("agentSessionListPoll: when to read the list again", () => {
  it("does not poll in the steady state", () => {
    expect(poll({ listed: [agentSession()] }).intervalMs).toBe(0);
  });

  it("does not poll before the first list arrives", () => {
    expect(
      poll({ listed: undefined, activeAgentSessionId: "c-1" }).intervalMs,
    ).toBe(0);
  });

  it("polls while a listed Session is running", () => {
    expect(
      poll({ listed: [agentSession({ status: "running" })] }).intervalMs,
    ).toBe(AGENT_SESSION_LIST_POLL_INTERVAL_MS);
  });

  it("polls while a watched Session is missing from the list", () => {
    expect(
      poll({
        watched: [{ id: "c-1", since: NOW - 1_000 }],
        listed: [agentSession({ id: "c-2" })],
        activeAgentSessionId: "c-2",
      }).intervalMs,
    ).toBe(AGENT_SESSION_LIST_POLL_INTERVAL_MS);
  });

  it("polls for a Session the route has only just named", () => {
    expect(poll({ activeAgentSessionId: "c-1" }).intervalMs).toBe(
      AGENT_SESSION_LIST_POLL_INTERVAL_MS,
    );
  });

  it("stops once the awaited Session has arrived and settled", () => {
    const first = poll({ activeAgentSessionId: "c-1" });
    expect(first.intervalMs).toBe(AGENT_SESSION_LIST_POLL_INTERVAL_MS);
    const second = poll({
      watched: first.watched,
      listed: [agentSession({ id: "c-1" })],
      activeAgentSessionId: "c-1",
    });
    expect(second.watched).toEqual([]);
    expect(second.intervalMs).toBe(0);
  });
});
