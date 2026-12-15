import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Button } from "./button";

describe("Button destructive variant", () => {
  it("keeps an opaque dark-mode fill with a dark foreground token", () => {
    render(<Button variant="destructive">Delete</Button>);

    const button = screen.getByRole("button", { name: "Delete" });
    expect(button).toHaveClass("bg-destructive", "text-destructive-foreground");
    expect(button).toHaveClass("dark:text-background");
    expect(button).not.toHaveClass("dark:bg-destructive/60");
  });
});
