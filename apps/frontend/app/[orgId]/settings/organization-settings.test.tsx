import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/components/organization-form", () => ({
  OrganizationForm: () => <div data-testid="organization-form" />,
}));

import OrgSettingsPage from "./organization-settings";

describe("Organization settings", () => {
  it("shows the Organization ID with a copy button", () => {
    render(<OrgSettingsPage orgId="org_123" />);

    const orgIdInput = screen.getByLabelText("Organization ID");
    expect(orgIdInput).toHaveValue("org_123");
    expect(orgIdInput).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Copy organization id" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("organization-form")).toBeInTheDocument();
  });
});
