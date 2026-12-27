import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { IconAction } from "./icon-action";

describe("IconAction", () => {
  it("forwards pressed, busy and class state to its button", () => {
    const onClick = vi.fn();
    render(
      <IconAction
        label="Show secret"
        className="shrink-0"
        aria-pressed
        aria-busy
        onClick={onClick}
      >
        <span aria-hidden="true" />
      </IconAction>,
    );

    const button = screen.getByRole("button", { name: "Show secret" });
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveClass("shrink-0");
  });

  it("keeps a link's tooltip and pressed state", () => {
    render(
      <IconAction label="Open settings" href="/org1/settings" aria-pressed>
        <span aria-hidden="true" />
      </IconAction>,
    );

    expect(screen.getByRole("link", { name: "Open settings" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
});
