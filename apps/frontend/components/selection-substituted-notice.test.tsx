import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";

import { SelectionSubstitutedNotice } from "./selection-substituted-notice";

describe("SelectionSubstitutedNotice", () => {
  it("insets the card to match the rest of the composer", () => {
    render(
      <SelectionSubstitutedNotice
        substitution={{ missing: "model", source: "chat" }}
      />,
    );

    expect(screen.getByRole("status")).toHaveClass("mx-3");
  });
});
