import { describe, it, expect, vi } from "vitest";
import { render as renderBare, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import { formatDate } from "@/lib/format-date";
import { Conversation } from "./ai-elements/conversation";
import { SessionRecap } from "./session-recap";

function render(ui: ReactElement) {
  return renderBare(<Conversation>{ui}</Conversation>);
}

const recap = {
  text: "First line\nSecond line",
  updatedAt: "2026-03-01T12:00:00.000Z",
};

describe("SessionRecap", () => {
  it("is collapsed by default and opens to the recap, headed with the date it was written", async () => {
    render(<SessionRecap recap={recap} />);

    expect(
      screen.getByRole("heading", { name: /Session recap/ }),
    ).toBeVisible();
    const toggle = screen.getByRole("button", { name: /Session recap/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAttribute("aria-controls");
    expect(screen.getByText(/First line/)).not.toBeVisible();
    await userEvent.setup().click(toggle);
    expect(screen.getByText(/Written/)).toHaveTextContent(
      formatDate(recap.updatedAt),
    );
    expect(screen.getByText(/First line/)).toBeVisible();
    expect(screen.getByText(/First line/)).toHaveClass("whitespace-pre-wrap");
    expect(screen.getByText(/First line/)).toHaveTextContent("Second line");
  });

  it("scrolls to the recap itself when opened, not to its end", async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
    render(<SessionRecap recap={recap} />);
    expect(scrollIntoView).not.toHaveBeenCalled();

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: /Session recap/ }));

    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    expect(scrollIntoView.mock.contexts[0]).toBe(
      screen.getByRole("region", { name: "Session recap" }),
    );
    scrollIntoView.mockRestore();
  });

  it("renders Markdown as plain text, with no image or link", () => {
    const markdown =
      "# Heading\n\n![picture](https://example.com/picture.png)\n[link](https://example.com)";
    render(<SessionRecap recap={{ ...recap, text: markdown }} />);

    const body = screen.getByText(/^# Heading/);
    expect(body).toHaveTextContent(
      "![picture](https://example.com/picture.png)",
    );
    expect(body).toHaveTextContent("[link](https://example.com)");
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("opens and collapses with the keyboard and announces its state", async () => {
    const user = userEvent.setup();
    render(<SessionRecap recap={recap} />);

    const toggle = screen.getByRole("button", { name: /Session recap/ });
    const panel = screen.getByText(/First line/);
    toggle.focus();
    await user.keyboard("{Enter}");

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(panel).toBeVisible();

    await user.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(panel).not.toBeVisible();
  });
});
