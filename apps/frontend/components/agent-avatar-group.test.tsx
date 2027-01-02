import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { AgentAvatarGroup } from "./agent-avatar-group";

function subAgent(id: string, name: string) {
  return { id, name, avatarColor: 1 };
}

function avatarCount(container: HTMLElement) {
  return container.querySelectorAll('[data-slot="avatar"].size-5').length;
}

describe("AgentAvatarGroup", () => {
  it("shows one avatar and the screen reader sentence for one Sub-Agent", () => {
    const { container } = render(
      <AgentAvatarGroup
        label="Can delegate to"
        agents={[subAgent("a1", "Worker")]}
        className="border-sidebar"
      />,
    );

    expect(avatarCount(container)).toBe(1);
    // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
    expect(container.querySelector('[data-slot="avatar"].size-5')).toHaveClass(
      "border-sidebar",
    );
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument();
    expect(screen.getByText("Can delegate to Worker")).toHaveClass("sr-only");
  });

  it("shows three avatars with no overflow for three Sub-Agents", () => {
    const { container } = render(
      <AgentAvatarGroup
        label="Can delegate to"
        agents={[
          subAgent("a1", "Worker"),
          subAgent("a2", "Researcher"),
          subAgent("a3", "Writer"),
        ]}
        className="border-card"
      />,
    );

    expect(avatarCount(container)).toBe(3);
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument();
    expect(
      screen.getByText("Can delegate to Worker, Researcher, Writer"),
    ).toBeInTheDocument();
  });

  it("shows five avatars and +2 for seven Sub-Agents, naming all seven to screen readers", () => {
    const { container } = render(
      <AgentAvatarGroup
        label="Can delegate to"
        agents={[
          subAgent("a1", "Worker"),
          subAgent("a2", "Researcher"),
          subAgent("a3", "Writer"),
          subAgent("a4", "Editor"),
          subAgent("a5", "Reviewer"),
          subAgent("a6", "Planner"),
          subAgent("a7", "Tester"),
        ]}
      />,
    );

    expect(avatarCount(container)).toBe(5);
    expect(screen.getByText("+2")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Can delegate to Worker, Researcher, Writer, Editor, Reviewer, Planner, Tester",
      ),
    ).toBeInTheDocument();
  });

  it("marks the avatars and overflow count hidden from screen readers", () => {
    const { container } = render(
      <AgentAvatarGroup
        label="Can delegate to"
        agents={[
          subAgent("a1", "Worker"),
          subAgent("a2", "Researcher"),
          subAgent("a3", "Writer"),
          subAgent("a4", "Editor"),
          subAgent("a5", "Reviewer"),
          subAgent("a6", "Planner"),
        ]}
      />,
    );

    // eslint-disable-next-line testing-library/no-node-access
    expect(screen.getByText("+1").parentElement).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(avatarCount(container)).toBe(5);
  });

  it("renders nothing without Sub-Agents", () => {
    const { container } = render(
      <AgentAvatarGroup label="Can delegate to" agents={[]} />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
