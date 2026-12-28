import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/components/workspace-form", () => ({
  WorkspaceForm: () => <div data-testid="workspace-form" />,
}));

import WorkspaceSettingsPage from "./workspace-settings";

describe("Workspace settings", () => {
  it("shows the Organization and Workspace IDs, each with a copy button", () => {
    render(<WorkspaceSettingsPage orgId="org_123" workspaceId="ws_456" />);

    const orgIdInput = screen.getByLabelText("Organization ID");
    expect(orgIdInput).toHaveValue("org_123");
    expect(orgIdInput).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Copy organization id" }),
    ).toBeInTheDocument();

    const workspaceIdInput = screen.getByLabelText("Workspace ID");
    expect(workspaceIdInput).toHaveValue("ws_456");
    expect(workspaceIdInput).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Copy workspace id" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("workspace-form")).toBeInTheDocument();
  });
});
