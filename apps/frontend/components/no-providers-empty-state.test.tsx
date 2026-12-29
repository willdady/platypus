import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { authMock, authState, resetSharedSpies } from "@/test/test-utils";

vi.mock("@/components/auth-provider", () => authMock);

import { NoProvidersEmptyState } from "./no-providers-empty-state";

beforeEach(resetSharedSpies);

function renderWorkspaceEmptyState(canManage?: boolean) {
  return render(
    <NoProvidersEmptyState
      orgId="org1"
      workspaceId="ws1"
      canManage={canManage}
    />,
  );
}

function attachButton() {
  return screen.queryByRole("link", { name: "Attach a provider" });
}

function orgProvidersLink() {
  return screen.queryByRole("link", { name: "Organization Providers" });
}

function adminHint() {
  return screen.queryByText(/Ask an organization admin to attach one\./);
}

describe("NoProvidersEmptyState", () => {
  it("offers an Org Admin attaching a provider and a link to Organization Providers", () => {
    authState.actor = "org-admin";
    authState.workspaceDelegation = null;

    renderWorkspaceEmptyState();

    expect(attachButton()).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/settings/providers",
    );
    expect(orgProvidersLink()).toHaveAttribute(
      "href",
      "/org1/settings/providers",
    );
    expect(adminHint()).not.toBeInTheDocument();
  });

  it("tells a Workspace Owner to ask an Org Admin, even with MCP self-management", () => {
    authState.actor = "workspace-owner";
    authState.workspaceDelegation = {
      mcpSelfManagement: true,
    };

    renderWorkspaceEmptyState();

    expect(attachButton()).not.toBeInTheDocument();
    expect(orgProvidersLink()).not.toBeInTheDocument();
    expect(adminHint()).toBeInTheDocument();
  });

  it("tells a plain Org member to ask an Org Admin", () => {
    authState.actor = "org-member";
    authState.workspaceDelegation = null;

    renderWorkspaceEmptyState();

    expect(attachButton()).not.toBeInTheDocument();
    expect(adminHint()).toBeInTheDocument();
  });

  it("lets an explicit canManage override the derived permission", () => {
    authState.actor = "org-admin";
    authState.workspaceDelegation = null;

    renderWorkspaceEmptyState(false);

    expect(attachButton()).not.toBeInTheDocument();
    expect(adminHint()).toBeInTheDocument();
  });

  it("lets an explicit canManage allow the actions where the derived rule denies them", () => {
    authState.actor = "workspace-owner";
    authState.workspaceDelegation = {
      mcpSelfManagement: false,
    };

    renderWorkspaceEmptyState(true);

    expect(attachButton()).toBeInTheDocument();
    expect(orgProvidersLink()).toBeInTheDocument();
    expect(adminHint()).not.toBeInTheDocument();
  });

  it("offers no Workspace CTA outside a Workspace", () => {
    authState.actor = "org-admin";
    authState.workspaceDelegation = null;

    render(<NoProvidersEmptyState orgId="org1" />);

    expect(attachButton()).not.toBeInTheDocument();
    expect(adminHint()).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Add a provider here, then attach it to the workspaces that should use it.",
      ),
    ).toBeInTheDocument();
  });
});
