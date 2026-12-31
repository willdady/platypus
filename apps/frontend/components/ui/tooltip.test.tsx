import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  isTooltipEscape,
} from "./tooltip";

function renderTooltip(onFocus?: () => void) {
  render(
    <Tooltip>
      <TooltipTrigger onFocus={onFocus}>Artifacts</TooltipTrigger>
      <TooltipContent>Artifacts list</TooltipContent>
    </Tooltip>,
  );
  return screen.getByRole("button", { name: "Artifacts" });
}

function focusVisible(button: HTMLElement, visible: boolean) {
  const matches = button.matches.bind(button);
  vi.spyOn(button, "matches").mockImplementation((selector) =>
    selector === ":focus-visible" ? visible : matches(selector),
  );
}

afterEach(() => vi.restoreAllMocks());

describe("TooltipTrigger", () => {
  it("stays closed when focus comes back without the keyboard, as on returning to the browser tab", () => {
    const onFocus = vi.fn();
    const button = renderTooltip(onFocus);
    focusVisible(button, false);

    fireEvent.focus(button);

    expect(onFocus).toHaveBeenCalledOnce();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("opens on keyboard focus", () => {
    const button = renderTooltip();
    focusVisible(button, true);

    fireEvent.focus(button);

    expect(screen.getByRole("tooltip")).toHaveTextContent("Artifacts list");
  });

  it("waits the shared 1000ms hover delay before opening", () => {
    vi.useFakeTimers();
    try {
      renderTooltip();
      const button = screen.getByRole("button", { name: "Artifacts" });

      fireEvent.pointerMove(button, { pointerType: "mouse" });
      act(() => {
        vi.advanceTimersByTime(999);
      });
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(screen.getByRole("tooltip")).toHaveTextContent("Artifacts list");
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes on Escape without hiding the press from page handlers", () => {
    render(
      <Tooltip defaultOpen>
        <TooltipTrigger>Artifacts</TooltipTrigger>
        <TooltipContent>Artifacts list</TooltipContent>
      </Tooltip>,
    );
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    let stopped = false;
    const listener = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        (!event.defaultPrevented || isTooltipEscape(event))
      ) {
        stopped = true;
      }
    };
    document.addEventListener("keydown", listener);

    fireEvent.keyDown(document.body, { key: "Escape" });
    document.removeEventListener("keydown", listener);

    expect(stopped).toBe(true);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});
