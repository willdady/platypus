import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  AGENT_SESSION_RECONNECTING_MESSAGE,
  AgentSessionReconnectingNotice,
} from "./agent-session-reconnecting-notice";

describe("AgentSessionReconnectingNotice", () => {
  // why: the Sessions docs quote this sentence, so it is pinned here
  it("says the reply is still being written", () => {
    render(<AgentSessionReconnectingNotice />);

    expect(screen.getByRole("status")).toHaveTextContent(
      AGENT_SESSION_RECONNECTING_MESSAGE,
    );
  });

  it("is announced politely rather than interrupting", () => {
    render(<AgentSessionReconnectingNotice />);

    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
  });
});
