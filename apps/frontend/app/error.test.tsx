import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import RootError from "./error";

describe("RootError", () => {
  it("remains the main landmark and fills the fixed-viewport body", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const retry = vi.fn();

    render(<RootError error={new Error("boom")} retry={retry} />);

    const main = screen.getByRole("main");
    expect(main).toHaveAttribute("id", "main-content");
    expect(main).toHaveClass("min-h-dvh", "items-center", "justify-center");
    expect(screen.getByText("Couldn't load this page")).toBeInTheDocument();
  });
});
