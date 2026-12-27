import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { ComponentType } from "react";
import {
  attachmentCreateSchema,
  type MCP,
  type Provider,
} from "@platypus/schemas";
import type { WorkspaceDelegationFlags } from "@/lib/authorization";
import {
  authMock,
  authState,
  swrMock,
  mockScopedSWR,
  resetListHarness,
  renderList,
  stubAcceptedSave,
  stubRejectedSave,
  stubSaveSequence,
  expectEntryActionVariant,
  mutate,
  menuItemLabels,
  confirmDialog,
} from "@/test/list-test-harness";
import {
  expectSentBodyToMatchSchema,
  openDropdownMenu,
} from "@/test/test-utils";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { ProvidersList } from "./providers-list";
import { McpList } from "./mcp-list";

type ScopedResource = (Provider | MCP) & {
  scope?: "organization" | "workspace";
};

const orgProvider = {
  id: "p1",
  name: "Shared OpenAI",
  providerType: "OpenAI",
  scope: "organization",
} as unknown as ScopedResource;

const orgMcp = {
  id: "m1",
  name: "Shared MCP",
  url: "https://shared.example.com/mcp",
  scope: "organization",
} as unknown as ScopedResource;

const workspaceProvider = {
  id: "p2",
  name: "Local OpenAI",
  providerType: "OpenAI",
  scope: "workspace",
} as unknown as ScopedResource;

const workspaceMcp = {
  id: "m2",
  name: "Local MCP",
  url: "https://local.example.com/mcp",
  scope: "workspace",
} as unknown as ScopedResource;

const RESOURCES: {
  name: string;
  List: ComponentType<{ orgId: string; workspaceId?: string }>;
  resourceType: "provider" | "mcp";
  entity: string;
  settingsPath: string;
  delegationFlag: keyof WorkspaceDelegationFlags;
  item: ScopedResource;
  workspaceItem: ScopedResource;
  dialogTitle: string;
  attachLabel: string;
  fetchErrorNoun: string;
  secondLine: string;
}[] = [
  {
    name: "provider",
    List: ProvidersList,
    resourceType: "provider",
    entity: "providers",
    settingsPath: "settings/providers",
    delegationFlag: "providerSelfManagement",
    item: orgProvider,
    workspaceItem: workspaceProvider,
    dialogTitle: "Detach shared provider",
    attachLabel: "Attach shared provider",
    fetchErrorNoun: "providers",
    secondLine: "OpenAI",
  },
  {
    name: "MCP",
    List: McpList,
    resourceType: "mcp",
    entity: "mcps",
    settingsPath: "settings/mcp",
    delegationFlag: "mcpSelfManagement",
    item: orgMcp,
    workspaceItem: workspaceMcp,
    dialogTitle: "Detach shared MCP server",
    attachLabel: "Attach shared MCP server",
    fetchErrorNoun: "MCP servers",
    secondLine: "https://local.example.com/mcp",
  },
];

beforeEach(resetListHarness);

describe.each(RESOURCES)(
  "$name list",
  ({
    List,
    resourceType,
    entity,
    settingsPath,
    delegationFlag,
    item,
    workspaceItem,
    dialogTitle,
    attachLabel,
    fetchErrorNoun,
    secondLine,
  }) => {
    const renderRows = (rows: ScopedResource[]) => {
      mockScopedSWR({ [`/${entity}`]: rows });
      return renderList(<List orgId="org1" workspaceId="ws1" />);
    };

    it("links each workspace row to its workspace settings page", async () => {
      await renderRows([workspaceItem]);

      expect(
        screen.getByRole("link", {
          name: new RegExp(workspaceItem.name),
        }),
      ).toHaveAttribute(
        "href",
        `/org1/workspace/ws1/${settingsPath}/${workspaceItem.id}`,
      );
    });

    it("links the create CTA to the workspace create page", async () => {
      await renderRows([item]);

      expect(screen.getByRole("link", { name: /^Add/ })).toHaveAttribute(
        "href",
        `/org1/workspace/ws1/${settingsPath}/create`,
      );
    });

    it("offers the create CTA solid inside the empty card", async () => {
      authState.actor = "org-admin";
      await renderRows([]);

      expectEntryActionVariant(
        screen.getByRole("link", { name: /^Add/ }),
        "empty",
      );
    });

    it("offers the create CTA outlined under a populated list", async () => {
      await renderRows([item]);

      expectEntryActionVariant(
        screen.getByRole("link", { name: /^Add/ }),
        "populated",
      );
    });

    it("offers a delegated Workspace Owner the create page when the workspace has none", async () => {
      authState.actor = "workspace-owner";
      authState.workspaceDelegation = { [delegationFlag]: true };
      await renderRows([]);

      expect(screen.getByText(/^No .* configured$/)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /^Add/ })).toHaveAttribute(
        "href",
        `/org1/workspace/ws1/${settingsPath}/create`,
      );
    });

    it("offers a non-delegated Workspace Owner no create CTA when the workspace has none", async () => {
      authState.actor = "workspace-owner";
      authState.workspaceDelegation = { [delegationFlag]: false };
      await renderRows([]);

      expect(
        screen.getByText(/Ask an organization admin to add one/),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("link", { name: /^Add/ }),
      ).not.toBeInTheDocument();
    });

    it("offers an Org Admin both create and attach when the workspace has none", async () => {
      authState.actor = "org-admin";
      await renderRows([]);

      expect(screen.getByText(/^No .* configured$/)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /^Add/ })).toHaveAttribute(
        "href",
        `/org1/workspace/ws1/${settingsPath}/create`,
      );
      expect(
        screen.getByRole("button", { name: attachLabel }),
      ).toBeInTheDocument();
    });

    it("shows the Organization's empty card with its create CTA when it has none", async () => {
      authState.actor = "org-admin";
      mockScopedSWR({ [`/${entity}`]: [] });
      await renderList(<List orgId="org1" />);

      expect(screen.getByText(/^No .* configured$/)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /^Add/ })).toHaveAttribute(
        "href",
        `/org1/${settingsPath}/create`,
      );
      expect(
        screen.queryByRole("button", { name: /^Attach shared/ }),
      ).not.toBeInTheDocument();
    });

    it("renders a fetch failure rather than swallowing it", async () => {
      mockScopedSWR({
        [`/${entity}`]: {
          error: {
            message: "An error occurred while fetching the data.",
            info: { error: "Server exploded" },
          },
        },
      });
      await renderList(<List orgId="org1" workspaceId="ws1" />);

      expect(
        screen.getByText(`Failed to load ${fetchErrorNoun}. Server exploded`),
      ).toBeInTheDocument();
    });

    it("holds the rows and action buttons with a skeleton while loading", async () => {
      authState.actor = "org-admin";
      mockScopedSWR({ [`/${entity}`]: { isLoading: true } });
      await renderList(<List orgId="org1" workspaceId="ws1" />);

      expect(
        screen.getByRole("status", { name: `Loading ${fetchErrorNoun}` }),
      ).toHaveAttribute("aria-busy", "true");
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
      expect(screen.queryByText(/configured/)).not.toBeInTheDocument();
    });

    it("reserves the Organization badge and both meta lines in the Organization skeleton", async () => {
      authState.actor = "org-admin";
      mockScopedSWR({ [`/${entity}`]: { isLoading: true } });
      await renderList(<List orgId="org1" />);

      const loading = screen.getByRole("status", {
        name: `Loading ${fetchErrorNoun}`,
      });
      /* eslint-disable testing-library/no-node-access */
      expect(loading.querySelectorAll(".h-badge.rounded-full")).toHaveLength(4);
      expect(loading.querySelectorAll(".mt-1.h-4")).toHaveLength(8);
      /* eslint-enable testing-library/no-node-access */
    });

    it("shows the row's second line under its name", async () => {
      await renderRows([workspaceItem]);

      expect(screen.getByText(secondLine)).toBeInTheDocument();
    });

    it("ellipsizes the row's second line, keeping the full value on hover", async () => {
      await renderRows([workspaceItem]);

      const line = screen.getByText(secondLine);
      expect(line).toHaveClass("line-clamp-1", "min-h-[1lh]");
      expect(line).toHaveAttribute("title", secondLine);
    });

    it("gives a workspace row Edit, then Delete", async () => {
      await renderRows([workspaceItem]);
      await openDropdownMenu();

      expect(menuItemLabels()).toEqual(["Edit", "Delete"]);
    });

    it("gives a row the caller can't manage only Edit", async () => {
      authState.actor = "workspace-owner";
      authState.workspaceDelegation = { [delegationFlag]: false };
      await renderRows([workspaceItem]);
      await openDropdownMenu();

      expect(menuItemLabels()).toEqual(["Edit"]);
    });

    it("deletes a workspace row after confirmation and revalidates", async () => {
      const fetchMock = stubAcceptedSave();
      await renderRows([workspaceItem]);
      await openDropdownMenu();
      fireEvent.click(screen.getByText("Delete"));

      expect(fetchMock).not.toHaveBeenCalled();
      await confirmDialog("Delete");

      await waitFor(() => expect(mutate).toHaveBeenCalled());
      expect(fetchMock).toHaveBeenCalledWith(
        `http://test/organizations/org1/workspaces/ws1/${entity}/${workspaceItem.id}`,
        expect.objectContaining({ method: "DELETE" }),
      );
    });

    it("gives a Shared row Edit in org settings, then Detach, and no click action", async () => {
      await renderRows([item]);
      fireEvent.click(screen.getByText(item.name));
      expect(screen.queryByText(dialogTitle)).not.toBeInTheDocument();
      expect(
        within(screen.getByRole("group", { name: item.name })).queryByRole(
          "link",
        ),
      ).not.toBeInTheDocument();

      await openDropdownMenu();
      expect(menuItemLabels()).toEqual(["Edit in org settings", "Detach"]);
      expect(
        screen.getByRole("menuitem", { name: /Edit in org settings/ }),
      ).toHaveAttribute("href", `/org1/${settingsPath}/${item.id}`);
    });

    it("gives a Shared row no menu when the caller can't manage Shared resources", async () => {
      authState.actor = "workspace-owner";
      await renderRows([item]);

      expect(
        screen.queryByRole("button", { name: `Actions for ${item.name}` }),
      ).not.toBeInTheDocument();
    });

    it("points the detach dialog's Org settings link at the organization page", async () => {
      await renderRows([item]);
      await openDropdownMenu();
      fireEvent.click(screen.getByText("Detach"));

      expect(
        screen.getByRole("link", { name: /Org settings/ }),
      ).toHaveAttribute("href", `/org1/${settingsPath}/${item.id}`);
    });

    it("detaches through the request module and revalidates on success", async () => {
      const fetchMock = stubAcceptedSave();

      await renderRows([item]);
      await openDropdownMenu();
      fireEvent.click(screen.getByText("Detach"));
      fireEvent.click(screen.getByRole("button", { name: /Detach/ }));

      await waitFor(() => expect(mutate).toHaveBeenCalled());
      expect(fetchMock).toHaveBeenCalledWith(
        `http://test/organizations/org1/workspaces/ws1/attachments/${resourceType}/${item.id}`,
        expect.objectContaining({ method: "DELETE" }),
      );
      expect(screen.queryByText(dialogTitle)).not.toBeInTheDocument();
    });

    describe("on the Organization surface", () => {
      const renderOrgRows = (rows: ScopedResource[], menuItem?: string) => {
        mockScopedSWR({ [`/${entity}`]: rows });
        return renderList(<List orgId="org1" />, menuItem);
      };

      it("gives an Org Admin's row Edit, Manage attachments, then Delete", async () => {
        authState.actor = "org-admin";
        await renderOrgRows([item]);
        await openDropdownMenu();

        expect(menuItemLabels()).toEqual([
          "Edit",
          "Manage attachments",
          "Delete",
        ]);
      });

      it("attaches the row to a Workspace from Manage attachments", async () => {
        authState.actor = "org-admin";
        const fetchMock = stubAcceptedSave();
        mockScopedSWR({
          "/attachments?": [],
          "/workspaces": [{ id: "ws1", name: "Engineering" }],
        });
        await renderOrgRows([item], "Manage attachments");
        fireEvent.click(await screen.findByText("Engineering"));

        await waitFor(() =>
          expect(fetchMock).toHaveBeenCalledWith(
            "http://test/organizations/org1/workspaces/ws1/attachments",
            expect.objectContaining({
              method: "POST",
              body: JSON.stringify({
                resourceType,
                resourceId: item.id,
              }),
            }),
          ),
        );
        expect(
          expectSentBodyToMatchSchema(fetchMock, attachmentCreateSchema),
        ).toEqual({ resourceType, resourceId: item.id });
      });

      it("shows an Org Admin how many Workspaces each row is shared with", async () => {
        authState.actor = "org-admin";
        mockScopedSWR({
          "/attachments?": [{ workspaceId: "ws1", workspaceName: "Eng" }],
        });
        await renderOrgRows([item]);

        expect(screen.getByText("1 workspace")).toBeInTheDocument();
      });

      it("warns an Org Admin about a row attached to no Workspaces", async () => {
        authState.actor = "org-admin";
        mockScopedSWR({ "/attachments?": [] });
        await renderOrgRows([item]);

        expect(
          screen.getByText("Not attached to any workspaces."),
        ).toBeInTheDocument();
        /* eslint-disable testing-library/no-node-access */
        expect(
          screen.getByText("Not attached to any workspaces.").parentElement,
        ).toHaveClass("h-4");
        /* eslint-enable testing-library/no-node-access */
        expect(
          screen.getByRole("link", { name: new RegExp(item.name) }),
        ).toHaveClass("border-warning");
      });

      it("keeps the warning line's height when a row is attached to a Workspace", async () => {
        authState.actor = "org-admin";
        mockScopedSWR({
          "/attachments?": [{ workspaceId: "ws1", workspaceName: "Eng" }],
        });
        await renderOrgRows([item]);

        expect(screen.getByText("1 workspace")).toBeInTheDocument();
        /* eslint-disable testing-library/no-node-access */
        expect(
          screen
            .getByRole("link", { name: new RegExp(item.name) })
            .querySelectorAll(".mt-1.h-4"),
        ).toHaveLength(1);
        /* eslint-enable testing-library/no-node-access */
      });

      it("doesn't warn about a row attached to a Workspace", async () => {
        authState.actor = "org-admin";
        mockScopedSWR({
          "/attachments?": [{ workspaceId: "ws1", workspaceName: "Eng" }],
        });
        await renderOrgRows([item]);

        expect(
          screen.queryByText("Not attached to any workspaces."),
        ).not.toBeInTheDocument();
        expect(
          screen.getByRole("link", { name: new RegExp(item.name) }),
        ).not.toHaveClass("border-warning");
      });

      it("doesn't warn while the attachment read is loading", async () => {
        authState.actor = "org-admin";
        mockScopedSWR({ "/attachments?": { isLoading: true } });
        await renderOrgRows([item]);

        expect(
          screen.queryByText("Not attached to any workspaces."),
        ).not.toBeInTheDocument();
        expect(
          screen.getByRole("link", { name: new RegExp(item.name) }),
        ).not.toHaveClass("border-warning");
      });

      it("shows a non-admin neither the badge nor Manage attachments", async () => {
        authState.actor = "member";
        mockScopedSWR({
          "/attachments?": [{ workspaceId: "ws1", workspaceName: "Eng" }],
        });
        await renderOrgRows([item]);

        expect(screen.queryByText("1 workspace")).not.toBeInTheDocument();
        expect(
          screen.queryByText("Not attached to any workspaces."),
        ).not.toBeInTheDocument();
        await openDropdownMenu();
        expect(menuItemLabels()).toEqual(["Edit", "Delete"]);
      });

      it("blocks deleting a row still attached to a Workspace, sending no DELETE", async () => {
        authState.actor = "org-admin";
        const fetchMock = stubAcceptedSave({ results: [{ id: "att1" }] });
        await renderOrgRows([item], "Delete");

        expect(
          await screen.findByText(/is shared with 1 workspace\./),
        ).toBeInTheDocument();
        expect(fetchMock).toHaveBeenCalledWith(
          `http://test/organizations/org1/attachments?resourceType=${resourceType}&resourceId=${item.id}`,
          expect.objectContaining({ credentials: "include" }),
        );
        expect(fetchMock).not.toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ method: "DELETE" }),
        );
      });

      it("deletes an unattached row after confirmation", async () => {
        authState.actor = "org-admin";
        const fetchMock = stubSaveSequence(
          { status: 200, body: { results: [] } },
          { status: 200, body: {} },
        );
        await renderOrgRows([item], "Delete");
        await confirmDialog("Delete");

        await waitFor(() => expect(mutate).toHaveBeenCalled());
        expect(fetchMock).toHaveBeenCalledWith(
          `http://test/organizations/org1/${entity}/${item.id}`,
          expect.objectContaining({ method: "DELETE" }),
        );
      });
    });

    it("surfaces the backend's reason and keeps the dialog open when detach is refused", async () => {
      stubRejectedSave(
        "This resource is in use by an agent in this workspace",
        409,
      );

      await renderRows([item]);
      await openDropdownMenu();
      fireEvent.click(screen.getByText("Detach"));
      fireEvent.click(screen.getByRole("button", { name: /Detach/ }));

      expect(
        await screen.findByText(
          "This resource is in use by an agent in this workspace",
        ),
      ).toBeInTheDocument();

      expect(mutate).not.toHaveBeenCalled();
      expect(screen.getByText(dialogTitle)).toBeInTheDocument();
    });
  },
);
