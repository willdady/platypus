import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  CHAT_UPGRADE_DOCS_URL,
  ChatUpgradeNotice,
} from "./chat-upgrade-notice";

describe("ChatUpgradeNotice", () => {
  it("shows for an existing Chat with no Agent", () => {
    render(<ChatUpgradeNotice chatData={{ affectedByUpgrade: true }} />);

    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent(
      "This Chat is deleted on upgrading to 5.0.",
    );
    expect(
      screen.getByRole("link", { name: "Read the upgrade docs" }),
    ).toHaveAttribute("href", CHAT_UPGRADE_DOCS_URL);
    expect(notice).not.toHaveTextContent(
      /\b(20\d\d|January|February|March|April|May|June|July|August|September|October|November|December)\b/i,
    );
  });

  it("shows for an existing Chat whose Agent was deleted", () => {
    render(<ChatUpgradeNotice chatData={{ affectedByUpgrade: true }} />);

    expect(
      screen.getByText(/This Chat is deleted on upgrading to 5.0/),
    ).toBeInTheDocument();
  });

  it("does not show for a Chat whose Shared Agent is only detached", () => {
    render(<ChatUpgradeNotice chatData={{}} />);

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("does not show for a Chat with an Agent, nor before the Chat loads", () => {
    const view = render(<ChatUpgradeNotice chatData={undefined} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    view.rerender(<ChatUpgradeNotice chatData={{}} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("does not show for a new unsent Chat", () => {
    render(<ChatUpgradeNotice chatData={null} />);

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("cannot be dismissed", () => {
    render(<ChatUpgradeNotice chatData={{ affectedByUpgrade: true }} />);

    expect(
      screen.queryByRole("button", { name: /dismiss|close/i }),
    ).not.toBeInTheDocument();
  });
});
