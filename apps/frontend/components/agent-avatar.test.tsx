import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { AgentAvatar } from "./agent-avatar";

const agent = { name: "Helper" };

class TestImage extends EventTarget {
  src = "";
  complete = true;
  naturalWidth = 32;
}

describe("AgentAvatar", () => {
  beforeEach(() => {
    vi.stubGlobal("Image", TestImage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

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

  it("shows the bot icon on the Agent's colour when there is no picture", () => {
    render(<AgentAvatar agent={{ ...agent, avatarColor: 3 }} />);

    const fallback = screen.getByRole("img", { name: "Helper avatar" });
    // why: jsdom's computed style drops oklch values, so read the inline style as written
    /* eslint-disable jest-dom/prefer-to-have-style */
    expect(fallback).toHaveAttribute(
      "style",
      "background-color: oklch(var(--avatar-bg) 105); color: oklch(var(--avatar-fg) 105);",
    );
    /* eslint-enable jest-dom/prefer-to-have-style */
  });

  it("shows the picture plainly when the Agent has one", () => {
    render(
      <AgentAvatar
        agent={{
          ...agent,
          avatarUrl: "https://example.com/helper.png",
          avatarColor: 3,
        }}
      />,
    );

    expect(screen.getByAltText("Helper")).toHaveAttribute(
      "src",
      "https://example.com/helper.png",
    );
    expect(
      screen.queryByRole("img", { name: "Helper avatar" }),
    ).not.toBeInTheDocument();
  });

  it("stays grey when the Agent has neither a picture nor a colour", () => {
    render(<AgentAvatar agent={agent} />);

    const fallback = screen.getByRole("img", { name: "Helper avatar" });
    expect(fallback).not.toHaveAttribute("style");
  });
});
