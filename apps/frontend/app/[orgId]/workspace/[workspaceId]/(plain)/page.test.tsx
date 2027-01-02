import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import {
  authMock,
  authState,
  mockScopedSWR,
  mutate,
  navigationMock,
  renderList,
  resetListHarness,
  swrMock,
} from "@/test/list-test-harness";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("next/navigation", () => ({
  ...navigationMock,
  useParams: () => ({ orgId: "org1", workspaceId: "ws1" }),
}));
vi.mock("swr", () => swrMock);

import Workspace from "./page";

const WORKSPACE = { id: "ws1", organizationId: "org1", name: "Research" };

const workspaceRead = { "/workspaces/ws1": { data: WORKSPACE } };

beforeEach(() => {
  resetListHarness();
  localStorage.clear();
});

afterEach(() => {
  authState.ownsWorkspace = undefined;
});

describe("Workspace home", () => {
  it("shows the workspace skeleton while providers are loading", async () => {
    mockScopedSWR({
      "/providers": { isLoading: true },
      ...workspaceRead,
    });
    await renderList(<Workspace />);

    expect(
      screen.getByRole("status", { name: "Loading workspace" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No providers configured"),
    ).not.toBeInTheDocument();
  });

  it("offers to add a provider when the workspace has none", async () => {
    mockScopedSWR({ "/providers": [], ...workspaceRead });
    await renderList(<Workspace />);

    expect(screen.getByText("No providers configured")).toBeInTheDocument();
  });

  it("links to the Agent form when a Provider is configured and there are no Agents", async () => {
    authState.ownsWorkspace = true;
    mockScopedSWR({
      "/providers": [
        {
          id: "p1",
          name: "OpenAI",
          modelIds: [{ id: "gpt-4o", passthroughFileTypes: [] }],
        },
      ],
      "/agents": [],
      ...workspaceRead,
    });
    await renderList(<Workspace />);

    expect(screen.getByText("No agents yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create agent" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/agents/create",
    );
  });

  it("shows a failed providers read as an error with a retry, not as no providers", async () => {
    mockScopedSWR({
      "/providers": { error: { status: 500, message: "Server error" } },
      ...workspaceRead,
    });
    await renderList(<Workspace />);

    expect(
      screen.getByText("Failed to load providers. Server error"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No providers configured"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mutate).toHaveBeenCalled();
  });

  it("lists pinned agents first in the one list, each marked with a pin", async () => {
    const agent = (id: string, name: string, isPinned: boolean) => ({
      id,
      name,
      description: "desc",
      scope: "workspace",
      isPinned,
      providerId: "p1",
      modelId: "gpt-4o",
      toolSetIds: [],
      skillIds: [],
      subAgentIds: [],
    });
    mockScopedSWR({
      "/agents": [agent("a1", "Triage", false), agent("a2", "Writer", true)],
      "/providers": [{ id: "p1", name: "OpenAI", modelIds: [] }],
      ...workspaceRead,
    });
    await renderList(<Workspace />);

    const rows = within(
      screen.getByRole("list", { name: "Agents" }),
    ).getAllByRole("listitem");
    expect(within(rows[0]).getByText("Writer")).toBeInTheDocument();
    expect(
      within(rows[0]).getByRole("img", { name: "Pinned" }),
    ).toBeInTheDocument();
    expect(within(rows[1]).getByText("Triage")).toBeInTheDocument();
    expect(
      within(rows[1]).queryByRole("img", { name: "Pinned" }),
    ).not.toBeInTheDocument();
  });

  it("keeps a hidden agent on the Workspace home", async () => {
    mockScopedSWR({
      "/agents": [
        {
          id: "a1",
          name: "Hidden Helper",
          description: "desc",
          isHidden: true,
          providerId: "p1",
          modelId: "gpt-4o",
          toolSetIds: [],
          skillIds: [],
          subAgentIds: [],
        },
      ],
      "/providers": [{ id: "p1", name: "OpenAI", modelIds: [] }],
      ...workspaceRead,
    });
    await renderList(<Workspace />);

    expect(
      within(screen.getByRole("list", { name: "Agents" })).getByText(
        "Hidden Helper",
      ),
    ).toBeInTheDocument();
  });

  it("shows no Pinned group when no agent is pinned", async () => {
    mockScopedSWR({
      "/agents": [
        {
          id: "a1",
          name: "Triage",
          description: "desc",
          isPinned: false,
          providerId: "p1",
          modelId: "gpt-4o",
          toolSetIds: [],
          skillIds: [],
          subAgentIds: [],
        },
      ],
      "/providers": [{ id: "p1", name: "OpenAI", modelIds: [] }],
      ...workspaceRead,
    });
    await renderList(<Workspace />);

    expect(screen.getByText("Triage")).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Pinned" }),
    ).not.toBeInTheDocument();
  });

  it("renders no count tiles above the Agents section", async () => {
    mockScopedSWR({
      "/providers": [{ id: "p1", name: "OpenAI", modelIds: [] }],
      "/agents": [
        {
          id: "a1",
          name: "Triage",
          description: "desc",
          providerId: "p1",
          modelId: "gpt-4o",
          toolSetIds: [],
          skillIds: [],
          subAgentIds: [],
        },
      ],
      "/skills": [{ id: "s1", name: "Sort" }],
      "/boards": [{ id: "b1", name: "Sprint planning" }],
      "/triggers": [
        {
          id: "t1",
          name: "Nightly job",
          type: "cron",
          enabled: true,
          agentId: "a1",
          config: { cronExpression: "0 0 * * *", timezone: "UTC" },
        },
      ],
      ...workspaceRead,
    });
    await renderList(<Workspace />);

    expect(screen.getByText("Triage")).toBeInTheDocument();
    for (const label of [
      "Agents",
      "Skills",
      "Triggers",
      "Boards",
      "Artifacts",
    ]) {
      expect(
        screen.queryByRole("group", { name: label }),
      ).not.toBeInTheDocument();
    }
    expect(screen.queryByText("Active AI assistants")).not.toBeInTheDocument();
    expect(screen.queryByText("Kanban boards")).not.toBeInTheDocument();
    expect(screen.queryByText("Versioned content")).not.toBeInTheDocument();
  });

  it("leaves the Boards section out of the loading skeleton", async () => {
    localStorage.setItem("section:boards:open", "true");
    mockScopedSWR({
      "/providers": { isLoading: true },
      ...workspaceRead,
    });
    await renderList(<Workspace />);

    const region = screen.getByRole("status", { name: "Loading workspace" });
    expect(within(region).getAllByRole("separator")).toHaveLength(2);
  });

  it("says the workspace is gone, with the way back, when the read returns none", async () => {
    mockScopedSWR({ "/workspaces/ws1": { data: undefined } });
    await renderList(<Workspace />);

    expect(screen.getByText("Workspace not found")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to Organization" }),
    ).toHaveAttribute("href", "/org1");
  });

  it("shows a failed workspace read as an error with a retry, not as not found", async () => {
    mockScopedSWR({
      "/workspaces/ws1": { error: { status: 500, message: "Server error" } },
    });
    await renderList(<Workspace />);

    expect(screen.getByText("Couldn't load workspace")).toBeInTheDocument();
    expect(screen.queryByText("Workspace not found")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mutate).toHaveBeenCalled();
  });
});
