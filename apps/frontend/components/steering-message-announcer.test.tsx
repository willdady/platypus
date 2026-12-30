import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { SteeringMessageAnnouncer } from "./steering-message-announcer";

function ids(...values: string[]) {
  return new Set(values);
}

function status() {
  return screen.getByRole("status");
}

describe("SteeringMessageAnnouncer", () => {
  it("says nothing for a reply loaded with a read message", () => {
    render(
      <SteeringMessageAnnouncer entryIds={ids("one")} waitingIds={ids()} />,
    );

    expect(status()).toHaveTextContent("");
  });

  it("announces once when a waiting message is read in the reply", () => {
    const { rerender } = render(
      <SteeringMessageAnnouncer entryIds={ids()} waitingIds={ids("one")} />,
    );
    rerender(
      <SteeringMessageAnnouncer entryIds={ids("one")} waitingIds={ids()} />,
    );
    expect(status()).toHaveTextContent("Your message was read by the Agent.");

    rerender(
      <SteeringMessageAnnouncer entryIds={ids("one")} waitingIds={ids()} />,
    );
    expect(status()).toHaveTextContent("Your message was read by the Agent.");
  });

  it("names the Agent that sent it in a delegated Session", () => {
    const { rerender } = render(
      <SteeringMessageAnnouncer
        entryIds={ids()}
        waitingIds={ids("one")}
        from="Planner"
      />,
    );
    rerender(
      <SteeringMessageAnnouncer
        entryIds={ids("one")}
        waitingIds={ids()}
        from="Planner"
      />,
    );
    expect(status()).toHaveTextContent(
      "A message from Planner was read by the Agent.",
    );
  });

  it("does not announce a message that was never waiting in this tab", () => {
    const { rerender } = render(
      <SteeringMessageAnnouncer entryIds={ids()} waitingIds={ids()} />,
    );

    rerender(
      <SteeringMessageAnnouncer entryIds={ids("one")} waitingIds={ids()} />,
    );

    expect(status()).toHaveTextContent("");
  });

  it("clears the announcement after a moment so a later message announces too", () => {
    vi.useFakeTimers();
    try {
      const { rerender } = render(
        <SteeringMessageAnnouncer entryIds={ids()} waitingIds={ids("one")} />,
      );
      rerender(
        <SteeringMessageAnnouncer entryIds={ids("one")} waitingIds={ids()} />,
      );
      expect(status()).toHaveTextContent("Your message was read by the Agent.");

      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(status()).toHaveTextContent("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a repeated announcement up for its own full moment", () => {
    vi.useFakeTimers();
    try {
      const { rerender } = render(
        <SteeringMessageAnnouncer entryIds={ids()} waitingIds={ids("one")} />,
      );
      rerender(
        <SteeringMessageAnnouncer entryIds={ids("one")} waitingIds={ids()} />,
      );
      act(() => {
        vi.advanceTimersByTime(600);
      });
      rerender(
        <SteeringMessageAnnouncer
          entryIds={ids("one")}
          waitingIds={ids("two")}
        />,
      );
      rerender(
        <SteeringMessageAnnouncer
          entryIds={ids("one", "two")}
          waitingIds={ids()}
        />,
      );

      act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(status()).toHaveTextContent("Your message was read by the Agent.");

      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(status()).toHaveTextContent("");
    } finally {
      vi.useRealTimers();
    }
  });
});
