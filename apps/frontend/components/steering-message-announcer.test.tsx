import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import type { PlatypusUIMessage } from "@platypus/schemas";
import { SteeringMessageAnnouncer } from "./steering-message-announcer";

function replyWithSteering(ids: string[]): PlatypusUIMessage {
  return {
    id: "a1",
    role: "assistant",
    parts: ids.map((id) => ({
      type: "steering-message" as const,
      id,
      parts: [{ type: "text" as const, text: id }],
    })),
  };
}

function status() {
  return screen.getByRole("status");
}

describe("SteeringMessageAnnouncer", () => {
  it("says nothing for a reply that already contains a read message", () => {
    render(
      <SteeringMessageAnnouncer messages={[replyWithSteering(["one"])]} />,
    );

    expect(status()).toHaveTextContent("");
  });

  it("announces once when a steering message appears in the reply", () => {
    const { rerender } = render(
      <SteeringMessageAnnouncer messages={[replyWithSteering([])]} />,
    );

    rerender(
      <SteeringMessageAnnouncer messages={[replyWithSteering(["one"])]} />,
    );
    expect(status()).toHaveTextContent("Your message was read by the Agent.");

    rerender(
      <SteeringMessageAnnouncer
        messages={[
          {
            ...replyWithSteering(["one"]),
            parts: [{ type: "text", text: "later" }],
          },
        ]}
      />,
    );
    expect(status()).toHaveTextContent("Your message was read by the Agent.");
  });

  it("clears the announcement after a moment so a later message announces too", () => {
    vi.useFakeTimers();
    try {
      const { rerender } = render(
        <SteeringMessageAnnouncer messages={[replyWithSteering([])]} />,
      );
      rerender(
        <SteeringMessageAnnouncer messages={[replyWithSteering(["one"])]} />,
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
});
