import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { MCP, Provider } from "@platypus/schemas";
import {
  authMock,
  authState,
  swrMock,
  mockScopedSWR,
  resetListHarness,
  renderList,
  stubAcceptedSave,
  stubSaveSequence,
  expectEntryActionVariant,
  mutate,
  menuItemLabels,
  confirmDialog,
} from "@/test/list-test-harness";
import { openDropdownMenu } from "@/test/test-utils";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { ProvidersList } from "./providers-list";
import { McpList } from "./mcp-list";

type ScopedResource = (Provider | MCP) & {
  scope?: "organization" | "workspace";
};

const sharedProvider = {
  id: "p1",
  name: "Shared OpenAI",
  providerType: "OpenAI",
  scope: "organization",
} as unknown as ScopedResource;

const sharedMcp = {
  id: "m1",
  name: "Shared MCP",
  url: "https://shared.example.com/mcp",
  scope: "organization",
} as unknown as ScopedResource;

const workspaceMcp = {
  id: "m2",
  name: "Local MCP",
  url: "https://local.example.com/mcp",
  scope: "workspace",
} as unknown as ScopedResource;

beforeEach(resetListHarness);

describe("ProvidersList on the Workspace surface", () => {
  const renderRows = (rows: ScopedResource[]) => {
    mockScopedSWR({ "/providers": rows });
    return renderList(<ProvidersList orgId="org1" workspaceId="ws1" />);
  };

  it("shows each attached Provider with no link or Organization badge", async () => {
    await renderRows([sharedProvider]);

    expect(screen.getByText("Shared OpenAI")).toBeInTheDocument();
    expect(screen.getByText("OpenAI")).toBeInTheDocument();
    expect(screen.queryByText("Organization")).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("group", { name: "Shared OpenAI" })).queryByRole(
        "link",
      ),
    ).not.toBeInTheDocument();
  });

  it("gives an Org Admin Edit in org settings then Detach", async () => {
    authState.actor = "org-admin";
    await renderRows([sharedProvider]);
    await openDropdownMenu();

    expect(menuItemLabels()).toEqual(["Edit in org settings", "Detach"]);
    expect(
      screen.getByRole("menuitem", { name: /Edit in org settings/ }),
    ).toHaveAttribute("href", "/org1/settings/providers/p1");
  });

  it("gives a Workspace Owner no menu and cannot add a Provider", async () => {
    authState.actor = "workspace-owner";
    await renderRows([sharedProvider]);

    expect(
      screen.queryByRole("button", { name: /Actions for/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Add provider/ }),
    ).not.toBeInTheDocument();
  });

  it("detaches through the attachment endpoint", async () => {
    const fetchMock = stubAcceptedSave();
    await renderRows([sharedProvider]);
    await openDropdownMenu();
    fireEvent.click(screen.getByText("Detach"));
    expect(screen.getByText("Detach provider")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Detach/ }));

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/attachments/provider/p1",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("offers an Org Admin Attach and the Manage providers link when empty", async () => {
    authState.actor = "org-admin";
    await renderRows([]);

    expect(screen.getByText("No providers configured")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Attach a provider" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Manage providers" }),
    ).toHaveAttribute("href", "/org1/settings/providers");
    expect(
      screen.queryByRole("link", { name: /Add provider/ }),
    ).not.toBeInTheDocument();
  });

  it("tells a Workspace Owner to ask an Org Admin when empty", async () => {
    authState.actor = "workspace-owner";
    authState.workspaceDelegation = { mcpSelfManagement: true };
    await renderRows([]);

    expect(
      screen.getByText(/Ask an organization admin to attach one/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Attach a provider" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Manage providers" }),
    ).not.toBeInTheDocument();
  });

  it("offers Attach underneath a populated list for an Org Admin", async () => {
    authState.actor = "org-admin";
    await renderRows([sharedProvider]);

    expect(
      screen.getByRole("button", { name: "Attach a provider" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Add provider/ }),
    ).not.toBeInTheDocument();
  });

  it("renders a fetch failure rather than swallowing it", async () => {
    mockScopedSWR({
      "/providers": {
        error: {
          message: "An error occurred while fetching the data.",
          info: { error: "Server exploded" },
        },
      },
    });
    await renderList(<ProvidersList orgId="org1" workspaceId="ws1" />);

    expect(
      screen.getByText("Failed to load providers. Server exploded"),
    ).toBeInTheDocument();
  });

  it("holds rows and actions with a skeleton while loading", async () => {
    authState.actor = "org-admin";
    mockScopedSWR({ "/providers": { isLoading: true } });
    await renderList(<ProvidersList orgId="org1" workspaceId="ws1" />);

    expect(
      screen.getByRole("status", { name: "Loading providers" }),
    ).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});

describe("ProvidersList on the Organization surface", () => {
  it("shows the create CTA solid when empty and outlined under a populated list", async () => {
    authState.actor = "org-admin";
    mockScopedSWR({ "/providers": [] });
    const { unmount } = await renderList(<ProvidersList orgId="org1" />);
    expectEntryActionVariant(
      screen.getByRole("link", { name: /^Add provider/ }),
      "empty",
    );
    unmount();

    mockScopedSWR({ "/providers": [sharedProvider] });
    await renderList(<ProvidersList orgId="org1" />);
    expectEntryActionVariant(
      screen.getByRole("link", { name: /^Add provider/ }),
      "populated",
    );
  });

  it("links the create CTA to the Organization create page", async () => {
    mockScopedSWR({ "/providers": [] });
    await renderList(<ProvidersList orgId="org1" />);

    expect(screen.getByRole("link", { name: /^Add provider/ })).toHaveAttribute(
      "href",
      "/org1/settings/providers/create",
    );
    expect(
      screen.queryByRole("button", { name: /^Attach/ }),
    ).not.toBeInTheDocument();
  });

  it("gives an Org Admin Edit, Manage attachments, then Delete", async () => {
    authState.actor = "org-admin";
    mockScopedSWR({
      "/providers": [sharedProvider],
      "/attachments?": [{ workspaceId: "ws1", workspaceName: "Eng" }],
    });
    await renderList(<ProvidersList orgId="org1" />);
    await openDropdownMenu();

    expect(menuItemLabels()).toEqual(["Edit", "Manage attachments", "Delete"]);
    expect(screen.getByText("1 workspace")).toBeInTheDocument();
  });

  it("warns about an unattached Provider", async () => {
    authState.actor = "org-admin";
    mockScopedSWR({
      "/providers": [sharedProvider],
      "/attachments?": [],
    });
    await renderList(<ProvidersList orgId="org1" />);

    expect(
      screen.getByText("Not attached to any workspaces."),
    ).toBeInTheDocument();
  });

  it("deletes an unattached Provider after confirmation", async () => {
    authState.actor = "org-admin";
    const fetchMock = stubSaveSequence(
      { status: 200, body: { results: [] } },
      { status: 200, body: {} },
    );
    mockScopedSWR({ "/providers": [sharedProvider] });
    await renderList(<ProvidersList orgId="org1" />, "Delete");
    await confirmDialog("Delete");

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/providers/p1",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("leaves a non-admin without the Manage attachments action", async () => {
    authState.actor = "org-member";
    mockScopedSWR({
      "/providers": [sharedProvider],
      "/attachments?": [{ workspaceId: "ws1", workspaceName: "Eng" }],
    });
    await renderList(<ProvidersList orgId="org1" />);
    await openDropdownMenu();

    expect(screen.queryByText("1 workspace")).not.toBeInTheDocument();
    expect(menuItemLabels()).toEqual(["Edit", "Delete"]);
  });

  it("shows a Provider's second line under its name", async () => {
    mockScopedSWR({ "/providers": [sharedProvider] });
    await renderList(<ProvidersList orgId="org1" />);

    expect(screen.getByText("OpenAI")).toBeInTheDocument();
    expect(screen.queryByText("Organization")).not.toBeInTheDocument();
  });
});

describe("McpList", () => {
  const renderMcp = (rows: ScopedResource[]) => {
    mockScopedSWR({ "/mcps": rows });
    return renderList(<McpList orgId="org1" workspaceId="ws1" />);
  };

  it("links a workspace MCP row to its workspace settings page", async () => {
    await renderMcp([workspaceMcp]);

    expect(screen.getByRole("link", { name: /Local MCP/ })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/settings/mcp/m2",
    );
  });

  it("shows no Organization badge on the Organization surface", async () => {
    mockScopedSWR({ "/mcps": [sharedMcp] });
    await renderList(<McpList orgId="org1" />);

    expect(screen.getByText("Shared MCP")).toBeInTheDocument();
    expect(screen.queryByText("Organization")).not.toBeInTheDocument();
  });

  it("links the create CTA to the workspace create page", async () => {
    await renderMcp([workspaceMcp]);

    expect(
      screen.getByRole("link", { name: /^Add MCP server/ }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/settings/mcp/create");
  });

  it("offers a delegated Workspace Owner the create page when empty", async () => {
    authState.actor = "workspace-owner";
    authState.workspaceDelegation = { mcpSelfManagement: true };
    await renderMcp([]);

    expect(
      screen.getByRole("link", { name: /^Add MCP server/ }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/settings/mcp/create");
  });

  it("offers a non-delegated Workspace Owner no create CTA when empty", async () => {
    authState.actor = "workspace-owner";
    authState.workspaceDelegation = { mcpSelfManagement: false };
    await renderMcp([]);

    expect(
      screen.getByText(/Ask an organization admin to add one/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /^Add MCP server/ }),
    ).not.toBeInTheDocument();
  });

  it("gives a workspace MCP row Edit, then Delete and deletes it", async () => {
    const fetchMock = stubAcceptedSave();
    await renderMcp([workspaceMcp]);
    await openDropdownMenu();
    expect(menuItemLabels()).toEqual(["Edit", "Delete"]);
    fireEvent.click(screen.getByText("Delete"));
    await confirmDialog("Delete");

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/mcps/m2",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("gives a Shared MCP row Edit in org settings, then Detach and no click action", async () => {
    await renderMcp([sharedMcp]);
    expect(screen.getByText("Organization")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Shared MCP"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("group", { name: "Shared MCP" })).queryByRole(
        "link",
      ),
    ).not.toBeInTheDocument();
    await openDropdownMenu();
    expect(menuItemLabels()).toEqual(["Edit in org settings", "Detach"]);
    expect(
      screen.getByRole("menuitem", { name: /Edit in org settings/ }),
    ).toHaveAttribute("href", "/org1/settings/mcp/m1");
  });

  it("offers an Org Admin create and attach when the workspace has none", async () => {
    authState.actor = "org-admin";
    await renderMcp([]);

    expect(
      screen.getByRole("link", { name: /^Add MCP server/ }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/settings/mcp/create");
    expect(
      screen.getByRole("button", { name: "Attach shared MCP server" }),
    ).toBeInTheDocument();
  });
});
