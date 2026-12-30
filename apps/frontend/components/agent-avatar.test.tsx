import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { AgentAvatar } from "./agent-avatar";

const agent = { name: "Helper" };

describe("AgentAvatar", () => {
  it("names the avatar beside its name by default", () => {
    render(<AgentAvatar agent={agent} />);

    expect(
      screen.getByRole("img", { name: "Helper avatar" }),
    ).toBeInTheDocument();
  });

  it("hides the avatar from screen readers when decorative", () => {
    render(<AgentAvatar agent={agent} decorative />);

    expect(
      screen.queryByRole("img", { name: "Helper avatar" }),
    ).not.toBeInTheDocument();
  });
});
