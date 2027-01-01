import { describe, it, expect, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { CollapsibleSection } from "./collapsible-section";

const KEY = "section:test:open";

function renderSection() {
  return render(
    <CollapsibleSection title="Skills" storageKey={KEY}>
      <p>Section body</p>
    </CollapsibleSection>,
  );
}

afterEach(() => {
  localStorage.clear();
});

describe("CollapsibleSection", () => {
  it("starts closed when it has never been toggled", () => {
    renderSection();

    expect(screen.queryByText("Section body")).not.toBeInTheDocument();
  });

  it("keeps the heading outside the toggle button and labels it", () => {
    render(
      <CollapsibleSection
        title="Skills"
        description="Reusable instructions"
        storageKey={KEY}
      >
        <p>Section body</p>
      </CollapsibleSection>,
    );

    const heading = screen.getByRole("heading", { name: "Skills" });
    const button = screen.getByRole("button", { name: /Skills/ });
    expect(heading).not.toContainElement(button);
    expect(button).toHaveAttribute(
      "aria-labelledby",
      `${heading.id} ${screen.getByText("Reusable instructions").id}`,
    );
  });

  // why: read during render, so a restored-open section paints open on its first frame
  it("opens on its first render when it was last left open", () => {
    localStorage.setItem(KEY, "true");
    renderSection();

    expect(screen.getByText("Section body")).toBeInTheDocument();
  });

  it("stays closed when it was last left closed", () => {
    localStorage.setItem(KEY, "false");
    renderSection();

    expect(screen.queryByText("Section body")).not.toBeInTheDocument();
  });

  it("persists a toggle", () => {
    renderSection();

    fireEvent.click(screen.getByRole("button", { name: /Skills/ }));

    expect(screen.getByText("Section body")).toBeInTheDocument();
    expect(localStorage.getItem(KEY)).toBe("true");
  });

  it("names the chevron trigger with a tooltip", () => {
    renderSection();
    const trigger = screen.getByRole("button", { name: /Skills/ });

    act(() => trigger.focus());

    expect(screen.getByRole("tooltip")).toHaveTextContent("Expand section");
  });
});
