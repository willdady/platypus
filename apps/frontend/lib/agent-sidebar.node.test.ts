import { describe, it, expect } from "vitest";
import {
  AGENT_LIST_IDLE_POLL_INTERVAL_MS,
  AGENT_LIST_POLL_INTERVAL_MS,
  agentListPollIntervalMs,
  filterAgentsByName,
  sortAgentsForSidebar,
} from "./agent-sidebar";
import { activeAgentIdFromPath } from "./active-agent";

type Row = {
  id: string;
  name: string;
  isPinned?: boolean;
  lastActiveAt?: string | null;
  isRunning?: boolean;
};

function row(id: string, name: string, over: Partial<Row> = {}): Row {
  return { id, name, ...over };
}

describe("sortAgentsForSidebar", () => {
  it("puts pinned Agents first by name, then active newest first, then the rest by name", () => {
    const agents = [
      row("a3", "Zeta", { lastActiveAt: "2026-03-01T00:00:00.000Z" }),
      row("a4", "Alpha"),
      row("a5", "Pinned B", {
        isPinned: true,
        lastActiveAt: "2026-04-01T00:00:00.000Z",
      }),
      row("a1", "Beta", { lastActiveAt: "2026-05-01T00:00:00.000Z" }),
      row("a6", "Pinned A", { isPinned: true }),
      row("a2", "Gamma", { lastActiveAt: "2026-05-01T00:00:00.000Z" }),
    ];

    expect(sortAgentsForSidebar(agents).map((agent) => agent.id)).toEqual([
      "a6",
      "a5",
      "a1",
      "a2",
      "a3",
      "a4",
    ]);
  });

  it("puts an Agent with no lastActiveAt after every active one", () => {
    const agents = [
      row("never", "Alpha", { lastActiveAt: null }),
      row("old", "Zeta", { lastActiveAt: "2020-01-01T00:00:00.000Z" }),
    ];

    expect(sortAgentsForSidebar(agents).map((agent) => agent.id)).toEqual([
      "old",
      "never",
    ]);
  });

  it("does not mutate its input", () => {
    const agents = [row("b", "Beta"), row("a", "Alpha")];
    sortAgentsForSidebar(agents);
    expect(agents.map((agent) => agent.id)).toEqual(["b", "a"]);
  });
});

describe("filterAgentsByName", () => {
  it("matches any part of the name ignoring case, keeping order", () => {
    const agents = [
      row("1", "Research"),
      row("2", "Writer"),
      row("3", "SEARCH helper"),
    ];
    expect(filterAgentsByName(agents, "sear").map((agent) => agent.id)).toEqual(
      ["1", "3"],
    );
  });

  it("returns everything for an empty or blank query", () => {
    const agents = [row("1", "Research")];
    expect(filterAgentsByName(agents, "").map((agent) => agent.id)).toEqual([
      "1",
    ]);
    expect(filterAgentsByName(agents, "  ").map((agent) => agent.id)).toEqual([
      "1",
    ]);
  });

  it("returns nothing when no name matches", () => {
    expect(filterAgentsByName([row("1", "Research")], "zzz")).toEqual([]);
  });
});

describe("agentListPollIntervalMs", () => {
  it("polls every 3 seconds while any Agent is replying", () => {
    expect(
      agentListPollIntervalMs([{ isRunning: false }, { isRunning: true }]),
    ).toBe(AGENT_LIST_POLL_INTERVAL_MS);
  });

  it("polls every 30 seconds otherwise", () => {
    expect(agentListPollIntervalMs([{ isRunning: false }])).toBe(
      AGENT_LIST_IDLE_POLL_INTERVAL_MS,
    );
    expect(agentListPollIntervalMs([])).toBe(AGENT_LIST_IDLE_POLL_INTERVAL_MS);
  });
});

describe("activeAgentIdFromPath", () => {
  const base = {
    orgId: "org1",
    workspaceId: "ws1",
  };

  it("finds the Agent of an open History or opening Agent route", () => {
    expect(
      activeAgentIdFromPath({
        ...base,
        pathname: "/org1/workspace/ws1/agents/a1/history",
      }),
    ).toBe("a1");
    expect(
      activeAgentIdFromPath({
        ...base,
        pathname: "/org1/workspace/ws1/agents/a1/sessions",
      }),
    ).toBe("a1");
  });

  it("finds the Agent of an open stored Session", () => {
    expect(
      activeAgentIdFromPath({
        ...base,
        pathname: "/org1/workspace/ws1/sessions/c1",
        sessionAgentId: "a2",
      }),
    ).toBe("a2");
  });

  it("finds the Agent of an empty new Session from the query", () => {
    expect(
      activeAgentIdFromPath({
        ...base,
        pathname: "/org1/workspace/ws1/sessions/new-id",
        searchAgentId: "a3",
      }),
    ).toBe("a3");
    expect(
      activeAgentIdFromPath({
        ...base,
        pathname: "/org1/workspace/ws1/sessions",
        searchAgentId: "a3",
      }),
    ).toBe("a3");
  });

  it("returns null off an Agent or Session route, or for another Workspace", () => {
    expect(
      activeAgentIdFromPath({ ...base, pathname: "/org1/workspace/ws1" }),
    ).toBeNull();
    expect(
      activeAgentIdFromPath({
        ...base,
        pathname: "/org1/workspace/ws2/sessions/c1",
        sessionAgentId: "a2",
      }),
    ).toBeNull();
  });
});
