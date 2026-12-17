import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Button } from "./button";
import { Badge } from "./badge";

describe("destructive primitives", () => {
  it("keeps an opaque destructive fill with dark-mode background text on Button", () => {
    render(<Button variant="destructive">Delete</Button>);
    const button = screen.getByRole("button", { name: "Delete" });
    expect(button).toHaveClass(
      "bg-destructive",
      "text-destructive-foreground",
      "dark:text-background",
    );
    expect(button).not.toHaveClass("dark:bg-destructive/60");
  });

  it("keeps an opaque destructive fill with dark-mode background text on Badge", () => {
    render(<Badge variant="destructive">Error</Badge>);
    const badge = screen.getByText("Error");
    expect(badge).toHaveClass(
      "bg-destructive",
      "text-destructive-foreground",
      "dark:text-background",
    );
    expect(badge).not.toHaveClass("dark:bg-destructive/60");
  });
});
