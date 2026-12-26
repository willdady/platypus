import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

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
});
