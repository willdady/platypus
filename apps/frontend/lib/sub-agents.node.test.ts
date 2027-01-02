import { describe, it, expect } from "vitest";
import { resolveSubAgents } from "./sub-agents";

type Row = {
  id: string;
  name: string;
  isHidden?: boolean;
};

function row(id: string, name: string, over: Partial<Row> = {}): Row {
  return { id, name, ...over };
}

describe("resolveSubAgents", () => {
  it("keeps the Agent's Sub-Agent order, not the list order", () => {
    const parent = { subAgentIds: ["c", "a", "b"] };
    const agents = [row("a", "Alpha"), row("b", "Beta"), row("c", "Gamma")];

    expect(resolveSubAgents(parent, agents).map((agent) => agent.id)).toEqual([
      "c",
      "a",
      "b",
    ]);
  });

  it("leaves out archived and detached Sub-Agents missing from the Workspace list", () => {
    const parent = { subAgentIds: ["a", "archived", "detached", "b"] };
    const agents = [row("a", "Alpha"), row("b", "Beta")];

    expect(resolveSubAgents(parent, agents).map((agent) => agent.id)).toEqual([
      "a",
      "b",
    ]);
  });

  it("keeps hidden Sub-Agents", () => {
    const parent = { subAgentIds: ["hidden", "shown"] };
    const agents = [
      row("hidden", "Hidden", { isHidden: true }),
      row("shown", "Shown"),
    ];

    expect(resolveSubAgents(parent, agents).map((agent) => agent.id)).toEqual([
      "hidden",
      "shown",
    ]);
  });
});
