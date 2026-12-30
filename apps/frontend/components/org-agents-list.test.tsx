import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Agent } from "@platypus/schemas";
import {
  authMock,
  swrMock,
  mockScopedSWR,
  resetListHarness,
  renderList,
  confirmDialog,
  stubSaveSequence,
  stubAcceptedSave,
  mutate,
  authState,
} from "@/test/list-test-harness";
import { openDropdownMenu, setupUser } from "@/test/test-utils";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { OrgAgentsList } from "./org-agents-list";

const sharedAgent: Agent = {
  id: "a1",
  name: "Shared Agent",
  description: "desc",
} as unknown as Agent;

function renderAgents(agents: Agent[], menuItem?: string) {
  mockScopedSWR({ "/agents": agents });
  return renderList(<OrgAgentsList orgId="org1" />, menuItem);
}

beforeEach(resetListHarness);

describe("OrgAgentsList cards", () => {
  it("opens a Shared Agent's edit page from its card", async () => {
    mockScopedSWR({ "/agents": [sharedAgent] });
    await renderList(<OrgAgentsList orgId="org1" />);

    expect(screen.getByRole("link", { name: /Shared Agent/ })).toHaveAttribute(
      "href",
      "/org1/settings/agents/a1",
    );
  });
});

describe("OrgAgentsList menu", () => {
  it("separates Archive from the other items", async () => {
    await renderAgents([sharedAgent]);
    await openDropdownMenu();

    const separator = screen.getByRole("separator");
    const manage = screen.getByRole("menuitem", { name: "Manage attachments" });
    const archive = screen.getByRole("menuitem", { name: "Archive" });
    expect(
      manage.compareDocumentPosition(separator) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      separator.compareDocumentPosition(archive) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe("OrgAgentsList archive", () => {
  it("archives a shared Agent for an Org Admin", async () => {
    const fetchMock = stubAcceptedSave({});

    await renderAgents([sharedAgent], "Archive");
    await confirmDialog("Archive");

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/agents/a1/archive",
      expect.objectContaining({ method: "PUT" }),
    );
  });

  it("surfaces the backend's refusal in the dialog and keeps the Agent", async () => {
    stubSaveSequence(
      { status: 409, body: { error: "Still referenced" } },
      { status: 409, body: { error: "Still referenced" } },
    );

    await renderAgents([sharedAgent], "Archive");
    await confirmDialog("Archive");

    expect(await screen.findByText("Still referenced")).toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("offers no Archive to an Org member", async () => {
    authState.actor = "org-member";
    await renderAgents([sharedAgent]);

    expect(
      screen.queryByRole("button", { name: "Actions for Shared Agent" }),
    ).not.toBeInTheDocument();
  });
});

describe("OrgAgentsList archived section", () => {
  const archived = {
    id: "old-agent",
    name: "Old Agent",
    reason: "archived",
  };

  const mockArchived = () =>
    mockScopedSWR({
      "/agents?archived=true": [archived],
      "/agents": [sharedAgent],
    });

  it("starts collapsed, lists archived Agents and restores one", async () => {
    const fetchMock = stubAcceptedSave({ message: "Agent restored" });
    mockArchived();
    render(<OrgAgentsList orgId="org1" />);

    const toggle = screen.getByRole("button", { name: "Archived" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Old Agent")).not.toBeInTheDocument();

    await setupUser().click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Old Agent")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Old Agent/ }),
    ).not.toBeInTheDocument();

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Actions for Old Agent" }),
      { button: 0, pointerId: 1 },
    );
    fireEvent.pointerUp(
      screen.getByRole("button", { name: "Actions for Old Agent" }),
      { button: 0, pointerId: 1 },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Old Agent" }),
      { button: 0 },
    );
    await setupUser().click(
      await screen.findByRole("menuitem", { name: "Restore" }),
    );

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/agents/old-agent/archive",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("shows the archived read failure with a retry instead of hiding the section", async () => {
    mockScopedSWR({
      "/agents?archived=true": { error: new Error("500") },
      "/agents": [sharedAgent],
    });
    render(<OrgAgentsList orgId="org1" />);

    expect(
      screen.getByText(/Failed to load archived agents/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mutate).toHaveBeenCalled();
  });

  it("renders nothing while the archived read loads", () => {
    mockScopedSWR({
      "/agents?archived=true": { isLoading: true },
      "/agents": [sharedAgent],
    });
    render(<OrgAgentsList orgId="org1" />);

    expect(
      screen.queryByRole("button", { name: "Archived" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Failed to load archived agents/),
    ).not.toBeInTheDocument();
  });

  it("is absent when no Agent is archived", async () => {
    mockScopedSWR({ "/agents?archived=true": [], "/agents": [sharedAgent] });
    render(<OrgAgentsList orgId="org1" />);

    expect(
      screen.queryByRole("button", { name: "Archived" }),
    ).not.toBeInTheDocument();
  });

  it("offers no Restore to an Org member", async () => {
    authState.actor = "org-member";
    mockArchived();
    render(<OrgAgentsList orgId="org1" />);
    await setupUser().click(screen.getByRole("button", { name: "Archived" }));

    expect(screen.getByText("Old Agent")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Actions for Old Agent" }),
    ).not.toBeInTheDocument();
  });
});

describe("OrgAgentsList unattached warning", () => {
  const card = () => screen.getByRole("link", { name: /Shared Agent/ });

  it("warns about an agent attached to no Workspaces", async () => {
    mockScopedSWR({ "/attachments?": [] });
    await renderAgents([sharedAgent]);

    expect(
      screen.getByText("Not attached to any workspaces."),
    ).toBeInTheDocument();
    expect(card()).toHaveClass("border-warning");
  });

  it("doesn't warn about an agent attached to a Workspace", async () => {
    mockScopedSWR({
      "/attachments?": [{ workspaceId: "ws1", workspaceName: "Eng" }],
    });
    await renderAgents([sharedAgent]);

    expect(
      screen.queryByText("Not attached to any workspaces."),
    ).not.toBeInTheDocument();
    expect(card()).not.toHaveClass("border-warning");
  });

  it("shows a non-admin no warning", async () => {
    authState.actor = "member";
    mockScopedSWR({ "/attachments?": [] });
    await renderAgents([sharedAgent]);

    expect(
      screen.queryByText("Not attached to any workspaces."),
    ).not.toBeInTheDocument();
    expect(card()).not.toHaveClass("border-warning");
  });
});

describe("OrgAgentsList empty state", () => {
  it("shows the empty state when the organization shares no agents", async () => {
    await renderAgents([]);

    expect(screen.getByText(/No shared agents yet/i)).toBeInTheDocument();
  });

  it("keeps the empty card but adjusts its copy when archived agents exist", async () => {
    mockScopedSWR({
      "/agents?archived=true": [
        { id: "old-agent", name: "Old Agent", reason: "archived" },
      ],
      "/agents": [],
    });
    render(<OrgAgentsList orgId="org1" />);

    expect(screen.getByText("No active shared agents")).toBeInTheDocument();
    expect(screen.queryByText("No shared agents yet")).not.toBeInTheDocument();
    expect(
      screen.getByText(/Archived shared agents appear in the Archived section/),
    ).toBeInTheDocument();
  });
});
