import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SubAgentAvatars } from "./sub-agent-avatars";

function subAgent(id: string, name: string) {
  return { id, name, avatarColor: 1 };
}

function avatarCount(container: HTMLElement) {
  return container.querySelectorAll('[data-slot="avatar"].size-4').length;
}

describe("SubAgentAvatars", () => {
  it("shows one avatar and the screen reader sentence for one Sub-Agent", () => {
    const { container } = render(
      <SubAgentAvatars
        subAgents={[subAgent("a1", "Worker")]}
        className="border-sidebar"
      />,
    );

    expect(avatarCount(container)).toBe(1);
    // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
    expect(container.querySelector('[data-slot="avatar"].size-4')).toHaveClass(
      "border-sidebar",
    );
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument();
    expect(screen.getByText("Can delegate to Worker")).toHaveClass("sr-only");
  });

  it("shows three avatars with no overflow for three Sub-Agents", () => {
    const { container } = render(
      <SubAgentAvatars
        subAgents={[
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

  it("shows three avatars and +2 for five Sub-Agents, naming all five to screen readers", () => {
    const { container } = render(
      <SubAgentAvatars
        subAgents={[
          subAgent("a1", "Worker"),
          subAgent("a2", "Researcher"),
          subAgent("a3", "Writer"),
          subAgent("a4", "Editor"),
          subAgent("a5", "Reviewer"),
        ]}
      />,
    );

    expect(avatarCount(container)).toBe(3);
    expect(screen.getByText("+2")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Can delegate to Worker, Researcher, Writer, Editor, Reviewer",
      ),
    ).toBeInTheDocument();
  });

  it("marks the avatars and overflow count hidden from screen readers", () => {
    const { container } = render(
      <SubAgentAvatars
        subAgents={[
          subAgent("a1", "Worker"),
          subAgent("a2", "Researcher"),
          subAgent("a3", "Writer"),
          subAgent("a4", "Editor"),
        ]}
      />,
    );

    // eslint-disable-next-line testing-library/no-node-access
    expect(screen.getByText("+1").parentElement).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(avatarCount(container)).toBe(3);
  });

  it("renders nothing without Sub-Agents", () => {
    const { container } = render(<SubAgentAvatars subAgents={[]} />);

    expect(container).toBeEmptyDOMElement();
  });
});
