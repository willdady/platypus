import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { CountTooltip } from "./count-tooltip";

describe("CountTooltip", () => {
  it("gives assistive tech the names without a focusable trigger", () => {
    render(
      <CountTooltip
        icon={<span aria-hidden="true" />}
        noun="agent"
        names={["Ada", "Grace"]}
      />,
    );

    expect(screen.getByText("2 agents")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("2 agents: Ada, Grace")).toHaveClass("sr-only");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("keeps every name when two have the same label", () => {
    render(
      <CountTooltip
        icon={<span aria-hidden="true" />}
        noun="workspace"
        names={["Team", "Team"]}
      />,
    );

    expect(screen.getByText("2 workspaces: Team, Team")).toHaveClass("sr-only");
  });

  it("renders an empty count as plain text", () => {
    render(
      <CountTooltip
        icon={<span aria-hidden="true" />}
        noun="skill"
        names={[]}
      />,
    );

    expect(screen.getByText("0 skills")).toBeInTheDocument();
    expect(screen.queryByText(/:/)).not.toBeInTheDocument();
  });
});
