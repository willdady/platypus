import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Badge } from "./badge";

describe("Badge destructive variant", () => {
  it("keeps an opaque dark-mode fill with a dark foreground token", () => {
    render(<Badge variant="destructive">3</Badge>);

    const badge = screen.getByText("3");
    expect(badge).toHaveClass("bg-destructive", "text-destructive-foreground");
    expect(badge).toHaveClass("dark:text-background");
    expect(badge).not.toHaveClass("dark:bg-destructive/60");
  });
});
