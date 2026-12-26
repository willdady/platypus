import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { formatDate } from "@/lib/format-date";
import { SessionRecap } from "./session-recap";

const recap = {
  text: "First line\nSecond line",
  updatedAt: "2026-03-01T12:00:00.000Z",
};

describe("SessionRecap", () => {
  it("is open by default with the heading and the date it was written", () => {
    render(<SessionRecap recap={recap} />);

    expect(
      screen.getByRole("heading", { name: /Session recap/ }),
    ).toBeVisible();
    const toggle = screen.getByRole("button", { name: /Session recap/ });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("aria-controls");
    expect(screen.getByText(/Written/)).toHaveTextContent(
      formatDate(recap.updatedAt),
    );
    expect(screen.getByText(/First line/)).toBeVisible();
    expect(screen.getByText(/First line/)).toHaveClass("whitespace-pre-wrap");
    expect(screen.getByText(/First line/)).toHaveTextContent("Second line");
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

  it("collapses with the keyboard and announces its state", async () => {
    const user = userEvent.setup();
    render(<SessionRecap recap={recap} />);

    const toggle = screen.getByRole("button", { name: /Session recap/ });
    const panel = screen.getByText(/First line/);
    toggle.focus();
    await user.keyboard("{Enter}");

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(panel).not.toBeVisible();

    await user.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(panel).toBeVisible();
  });

  it("opens again when remounted after collapsing", async () => {
    const user = userEvent.setup();
    const first = render(<SessionRecap recap={recap} />);
    await user.click(screen.getByRole("button", { name: /Session recap/ }));
    expect(
      screen.getByRole("button", { name: /Session recap/ }),
    ).toHaveAttribute("aria-expanded", "false");
    first.unmount();

    render(<SessionRecap recap={recap} />);

    expect(
      screen.getByRole("button", { name: /Session recap/ }),
    ).toHaveAttribute("aria-expanded", "true");
  });
});
