import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  HeaderActionsPortal,
  HeaderActionsProvider,
  HeaderActionsSlot,
} from "./header-actions";

describe("HeaderActionsPortal", () => {
  it("renders its controls in the slot below the provider", () => {
    render(
      <HeaderActionsProvider>
        <div data-testid="top-bar">
          <HeaderActionsSlot />
        </div>
        <HeaderActionsPortal>
          <button type="button">Files</button>
        </HeaderActionsPortal>
      </HeaderActionsProvider>,
    );

    expect(screen.getByTestId("top-bar")).toContainElement(
      screen.getByRole("button", { name: "Files" }),
    );
  });

  it("renders nothing while there is no slot", () => {
    render(
      <HeaderActionsProvider>
        <HeaderActionsPortal>
          <button type="button">Files</button>
        </HeaderActionsPortal>
      </HeaderActionsProvider>,
    );

    expect(
      screen.queryByRole("button", { name: "Files" }),
    ).not.toBeInTheDocument();
  });

  it("renders nothing outside a shell", () => {
    render(
      <HeaderActionsPortal>
        <button type="button">Files</button>
      </HeaderActionsPortal>,
    );

    expect(
      screen.queryByRole("button", { name: "Files" }),
    ).not.toBeInTheDocument();
  });
});
