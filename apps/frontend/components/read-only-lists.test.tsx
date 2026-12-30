import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import type { Workspace } from "@platypus/schemas";
import {
  authMock,
  swrMock,
  mockScopedSWR,
  resetListHarness,
  renderList,
} from "@/test/list-test-harness";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { WorkspaceList } from "./workspace-list";
import { PluginsList } from "./plugins-list";

beforeEach(resetListHarness);

describe("WorkspaceList", () => {
  const workspace = (id: string, name: string) =>
    ({ id, name }) as unknown as Workspace;

  it("lists the organization's workspaces by name, sorted", async () => {
    mockScopedSWR(
      {
        workspaces: [
          workspace("ws2", "Research"),
          workspace("ws1", "Delivery"),
        ],
      },
      { strict: true },
    );
    await renderList(<WorkspaceList orgId="org1" />);

    const names = screen
      .getAllByRole("link")
      .map((link) => link.textContent?.trim());
    expect(names).toEqual(["Delivery", "Research"]);
    expect(screen.getByText("Delivery")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Delivery/ })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1",
    );
  });

  it("renders no rows and no skeletons when the organization has none", async () => {
    mockScopedSWR({ workspaces: [] }, { strict: true });
    await renderList(<WorkspaceList orgId="org1" />);

    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.queryAllByTestId("workspace-skeleton")).toHaveLength(0);
  });

  it("holds the row space with skeletons while the read is in flight", async () => {
    mockScopedSWR({ workspaces: { isLoading: true } }, { strict: true });
    await renderList(<WorkspaceList orgId="org1" />);

    expect(
      screen.getByRole("status", { name: "Loading workspaces" }),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId("workspace-skeleton").length).toBeGreaterThan(
      0,
    );
  });

  it("says the read failed rather than rendering nothing", async () => {
    mockScopedSWR(
      { workspaces: { error: new Error("500") } },
      { strict: true },
    );
    await renderList(<WorkspaceList orgId="org1" />);

    expect(screen.getByText(/Failed to load workspaces/)).toBeInTheDocument();
  });
});

describe("PluginsList", () => {
  it("names each installed plugin", async () => {
    mockScopedSWR(
      {
        plugins: [
          {
            name: "acme-search",
            version: "1.2.0",
            contributions: {
              toolSets: [],
              sandboxBackends: [],
              webBackends: ["searx"],
            },
          },
        ],
      },
      { strict: true },
    );
    await renderList(<PluginsList orgId="org1" />);

    expect(screen.getByText("acme-search")).toBeInTheDocument();
  });

  it("points an empty deployment at its operator, not an install flow", async () => {
    mockScopedSWR({ plugins: [] }, { strict: true });
    await renderList(<PluginsList orgId="org1" />);

    expect(screen.getByText("No plugins installed")).toBeInTheDocument();
    expect(screen.getByText("PLATYPUS_PLUGINS")).toBeInTheDocument();
  });

  it("holds a placeholder, not the empty state, until the catalog arrives", async () => {
    mockScopedSWR({ plugins: { data: undefined } }, { strict: true });
    await renderList(<PluginsList orgId="org1" />);

    expect(
      screen.getByRole("status", { name: "Loading plugins" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("No plugins installed")).not.toBeInTheDocument();
  });

  it("distinguishes a failed catalog read from an empty one", async () => {
    mockScopedSWR({ plugins: { error: new Error("500") } }, { strict: true });
    await renderList(<PluginsList orgId="org1" />);

    expect(screen.getByText("Couldn't load plugins")).toBeInTheDocument();
    expect(screen.queryByText("No plugins installed")).not.toBeInTheDocument();
  });

  it("keeps the rows when only a revalidation fails", async () => {
    mockScopedSWR(
      {
        plugins: {
          data: {
            results: [
              {
                name: "acme-search",
                version: "1.2.0",
                contributions: {
                  toolSets: [],
                  sandboxBackends: [],
                  webBackends: ["searx"],
                },
              },
            ],
          },
          error: new Error("500"),
        },
      },
      { strict: true },
    );
    await renderList(<PluginsList orgId="org1" />);

    expect(screen.getByText("acme-search")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load plugins")).not.toBeInTheDocument();
  });
});
