import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  CHAT_UPGRADE_DOCS_URL,
  ChatUpgradeNotice,
} from "./chat-upgrade-notice";

const base = {
  chatData: null,
  agentId: "",
  isResolved: true,
};

describe("ChatUpgradeNotice", () => {
  it("shows for an existing Chat with no Agent", () => {
    render(
      <ChatUpgradeNotice
        {...base}
        chatData={{ agentId: undefined, affectedByUpgrade: true }}
      />,
    );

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
    render(
      <ChatUpgradeNotice
        {...base}
        chatData={{ agentId: "gone", affectedByUpgrade: true }}
      />,
    );

    expect(
      screen.getByText(/This Chat is deleted on upgrading to 5.0/),
    ).toBeInTheDocument();
  });

  it("does not show for a Chat whose Shared Agent is only detached", () => {
    render(
      <ChatUpgradeNotice
        {...base}
        chatData={{ agentId: "shared", affectedByUpgrade: false }}
      />,
    );

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("does not show for a Chat with an Agent, nor while Chat or Agents load", () => {
    const view = render(
      <ChatUpgradeNotice {...base} chatData={undefined} agentId="" />,
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    view.rerender(
      <ChatUpgradeNotice
        {...base}
        chatData={{ agentId: "a1", affectedByUpgrade: false }}
        agentId="a1"
        isResolved={false}
      />,
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    view.rerender(
      <ChatUpgradeNotice
        {...base}
        chatData={{ agentId: "a1", affectedByUpgrade: false }}
        agentId="a1"
        isResolved
      />,
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows for a new unsent Chat on a direct model, then drops when an Agent is picked", () => {
    const view = render(
      <ChatUpgradeNotice {...base} chatData={null} isResolved={false} />,
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    view.rerender(
      <ChatUpgradeNotice {...base} chatData={null} agentId="" isResolved />,
    );
    expect(
      screen.getByText(/This Chat is deleted on upgrading to 5.0/),
    ).toBeInTheDocument();

    view.rerender(
      <ChatUpgradeNotice {...base} chatData={null} agentId="a1" isResolved />,
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("cannot be dismissed", () => {
    render(
      <ChatUpgradeNotice
        {...base}
        chatData={{ agentId: undefined, affectedByUpgrade: true }}
      />,
    );

    expect(
      screen.queryByRole("button", { name: /dismiss|close/i }),
    ).not.toBeInTheDocument();
  });
});
