import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { Agent } from "@platypus/schemas";
import { ModelSelectorDialog } from "./model-selector-dialog";
import type { Serialized } from "@/lib/api-write";

function agent(id: string, name: string, isPinned = false): Serialized<Agent> {
  return { id, name, isPinned } as unknown as Serialized<Agent>;
}

function dialog(agents: Serialized<Agent>[], agentId = "", isOpen = true) {
  return (
    <ModelSelectorDialog
      agents={agents}
      agentId={agentId}
      isResolved
      isOpen={isOpen}
      onOpenChange={vi.fn()}
      onModelChange={vi.fn()}
    />
  );
}

describe("ModelSelectorDialog agent groups", () => {
  const namesIn = (group: string) =>
    within(screen.getByRole("group", { name: group }))
      .getAllByRole("option")
      .map((option) => option.textContent);

  it("shows pinned agents in a Pinned group above the Agents group", () => {
    render(
      dialog([
        agent("a1", "Triage"),
        agent("a2", "Writer", true),
        agent("a3", "Coder"),
      ]),
    );

    expect(namesIn("Pinned")).toEqual(["Writer"]);
    expect(namesIn("Agents")).toEqual(["Triage", "Coder"]);
    const pinned = screen.getByRole("group", { name: "Pinned" });
    const agents = screen.getByRole("group", { name: "Agents" });
    expect(
      pinned.compareDocumentPosition(agents) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows only the Agents group when nothing is pinned", () => {
    render(dialog([agent("a1", "Triage")]));

    expect(
      screen.queryByRole("group", { name: "Pinned" }),
    ).not.toBeInTheDocument();
    expect(namesIn("Agents")).toEqual(["Triage"]);
  });

  it("offers Agents and no bare models", () => {
    render(dialog([agent("a1", "Triage"), agent("a2", "Writer", true)]));

    expect(
      screen.queryByRole("group", { name: /Provider|model/i }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });
});

describe("ModelSelectorDialog trigger label", () => {
  it("shows the selected Agent's name", () => {
    render(dialog([agent("a1", "Writer")], "a1", false));

    expect(screen.getByRole("button", { name: /Writer/ })).toBeInTheDocument();
  });

  it("shows a neutral label when no Agent is selected", () => {
    render(dialog([agent("a1", "Writer")], "", false));

    expect(screen.getByText("Select Agent")).toBeInTheDocument();
  });
});
