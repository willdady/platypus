import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import {
  authMock,
  authState,
  mockScopedSWR,
  mutate,
  push,
  renderList,
  resetListHarness,
  swrMock,
  type ListRead,
} from "@/test/list-test-harness";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { CommandMenu } from "./command-menu";

async function openMenu() {
  await renderList(<CommandMenu orgId="org1" workspaceId="ws1" />);
  fireEvent.keyDown(document, { key: "k", metaKey: true });
}

beforeEach(() => {
  resetListHarness();
});

describe("CommandMenu", () => {
  it("names the command search after the dialog title", async () => {
    mockScopedSWR({ "/agents": [] });
    await openMenu();

    expect(
      screen.getByRole("combobox", { name: "Command palette" }),
    ).toBeInTheDocument();
  });

  it("lists the workspace's agents", async () => {
    mockScopedSWR({ "/agents": [{ id: "a1", name: "Researcher" }] });
    await openMenu();

    expect(screen.getByText("Researcher")).toBeInTheDocument();
  });

  it("lists a hidden agent in the Agents group", async () => {
    mockScopedSWR({
      "/agents": [{ id: "a1", name: "Hidden Helper", isHidden: true }],
    });
    await openMenu();

    expect(
      within(screen.getByRole("group", { name: "Agents" })).getByRole(
        "option",
        { name: "Hidden Helper" },
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Hidden" }),
    ).not.toBeInTheDocument();
  });

  it("lists pinned agents first, in their own group", async () => {
    mockScopedSWR({
      "/agents": [
        { id: "a1", name: "Researcher", isPinned: false },
        { id: "a2", name: "Writer", isPinned: true },
      ],
    });
    await openMenu();

    const pinned = screen.getByRole("group", { name: "Pinned agents" });
    const rest = screen.getByRole("group", { name: "Agents" });
    expect(
      within(pinned)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Writer"]);
    expect(
      within(rest)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Researcher"]);
    expect(
      pinned.compareDocumentPosition(rest) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows no Pinned agents group when nothing is pinned", async () => {
    mockScopedSWR({ "/agents": [{ id: "a1", name: "Researcher" }] });
    await openMenu();

    expect(
      screen.queryByRole("group", { name: "Pinned agents" }),
    ).not.toBeInTheDocument();
  });

  it.each(["agents", "boards", "triggers"])(
    "offers to retry a failed %s read rather than dropping the group",
    async (subject) => {
      mockScopedSWR({
        [`/${subject}`]: { error: { status: 500, message: "Server error" } },
      });
      await openMenu();

      const retry = screen.getByRole("option", {
        name: `Couldn't load ${subject}. Retry`,
      });
      fireEvent.click(retry);

      expect(mutate).toHaveBeenCalled();
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    },
  );

  it.each([
    ["Create agent", "New agent"],
    ["Create skill", "New skill"],
    ["Create board", "New board"],
    ["Create trigger", "New trigger"],
  ])("offers %s and not %s", async (label, oldLabel) => {
    await openMenu();

    expect(screen.getByRole("option", { name: label })).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: oldLabel }),
    ).not.toBeInTheDocument();
  });

  it.each<[string, string]>([
    ["Home", "/org1/workspace/ws1"],
    ["Boards", "/org1/workspace/ws1/boards"],
    ["Artifacts", "/org1/workspace/ws1/artifacts"],
  ])("navigates from the Go to group's %s", async (label, path) => {
    await openMenu();

    const goTo = screen.getByRole("group", { name: "Go to" });
    fireEvent.click(within(goTo).getByRole("option", { name: label }));

    expect(push).toHaveBeenCalledWith(path);
  });

  it("groups Home, Boards and Artifacts under Go to, with Home only once", async () => {
    await openMenu();

    const goTo = screen.getByRole("group", { name: "Go to" });
    expect(
      within(goTo)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Home", "Boards", "Artifacts"]);
    expect(screen.getAllByRole("option", { name: "Home" })).toHaveLength(1);
  });

  it.each<"operator" | "org-admin">(["operator", "org-admin"])(
    "offers %s All workspaces, opening the current Organization screen",
    async (actor) => {
      authState.actor = actor;
      await openMenu();

      const item = screen.getByRole("option", { name: "All workspaces" });
      expect(
        screen.queryByRole("option", { name: "Switch org" }),
      ).not.toBeInTheDocument();

      fireEvent.click(item);
      expect(push).toHaveBeenCalledWith("/org1");
    },
  );

  it.each<"workspace-owner" | "org-member">(["workspace-owner", "org-member"])(
    "hides All workspaces from %s",
    async (actor) => {
      authState.actor = actor;
      await openMenu();

      expect(
        screen.queryByRole("option", { name: "All workspaces" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("option", { name: "Switch org" }),
      ).not.toBeInTheDocument();
    },
  );

  it("keeps each Board in the menu beside the Go to group", async () => {
    mockScopedSWR({ "/boards": [{ id: "b1", name: "Sprint planning" }] });
    await openMenu();

    fireEvent.click(screen.getByRole("option", { name: "Sprint planning" }));
    expect(push).toHaveBeenCalledWith("/org1/workspace/ws1/boards/b1");
  });

  it("offers no New session command, so nothing starts a conversation without an Agent", async () => {
    mockScopedSWR({ "/providers": [{ id: "p1" }] });
    await openMenu();

    expect(
      screen.queryByRole("option", { name: "New session" }),
    ).not.toBeInTheDocument();
  });

  it.each<[string, ListRead]>([
    ["loading", { isLoading: true }],
    ["errored", { error: { status: 500, message: "Server error" } }],
    ["has providers", [{ id: "p1" }]],
  ])(
    "opens an Agent's Sessions screen while the providers read is %s",
    async (_, read) => {
      mockScopedSWR({
        "/providers": read,
        "/agents": [{ id: "a1", name: "Researcher" }],
      });
      await openMenu();

      fireEvent.click(screen.getByRole("option", { name: "Researcher" }));
      await waitFor(() =>
        expect(push).toHaveBeenCalledWith(
          "/org1/workspace/ws1/agents/a1/sessions",
        ),
      );
    },
  );

  it("opens pinned and unpinned Agents from their groups", async () => {
    mockScopedSWR({
      "/agents": [
        { id: "a1", name: "Researcher", isPinned: false },
        { id: "a2", name: "Writer", isPinned: true },
      ],
    });
    await openMenu();

    fireEvent.click(
      within(screen.getByRole("group", { name: "Pinned agents" })).getByRole(
        "option",
        { name: "Writer" },
      ),
    );
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        "/org1/workspace/ws1/agents/a2/sessions",
      ),
    );

    push.mockClear();
    fireEvent.keyDown(document, { key: "k", metaKey: true });
    fireEvent.click(
      within(screen.getByRole("group", { name: "Agents" })).getByRole(
        "option",
        { name: "Researcher" },
      ),
    );
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        "/org1/workspace/ws1/agents/a1/sessions",
      ),
    );
  });
});
