import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { Actor } from "@/lib/authorization";
import { SidebarProvider } from "@/components/ui/sidebar";

type Read = {
  data?: unknown;
  error?: unknown;
  isLoading?: boolean;
  mutate?: ReturnType<typeof vi.fn>;
};

type SwitcherState = {
  actor: Actor;
  reads: Map<string, Read>;
  mutate: ReturnType<typeof vi.fn>;
};

const state: SwitcherState = vi.hoisted(() => {
  const actor: Actor = "workspace-owner";
  const reads = new Map<string, Read>();
  return { actor, reads, mutate: vi.fn() };
});

vi.mock("@/components/auth-provider", () => ({
  useAuth: () => ({ actor: state.actor }),
}));

vi.mock("@/hooks/use-scoped-swr", () => ({
  useScopedSWR: (entity: string, scope: { workspaceId?: string } | null) => {
    const read = state.reads.get(`${scope?.workspaceId ?? ""}|${entity}`) ?? {
      data: undefined,
      isLoading: false,
    };
    return {
      data: read.data,
      error: read.error,
      isLoading: read.isLoading ?? false,
      mutate: read.mutate ?? state.mutate,
    };
  },
}));

import { WorkspaceSwitcher } from "./workspace-switcher";

function setRead(entity: string, read: Read, prefix = "") {
  state.reads.set(`${prefix}|${entity}`, read);
}

function seedCurrent({
  organizationName = "Acme",
  workspaceName = "Marketing",
  workspaceId = "ws-current",
} = {}) {
  setRead("organizations/org1", {
    data: { id: "org1", name: organizationName },
    isLoading: false,
  });
  setRead(`workspaces/${workspaceId}`, {
    data: { id: workspaceId, name: workspaceName, organizationId: "org1" },
    isLoading: false,
  });
}

function seedOwn(results: unknown[]) {
  setRead("users/me/workspaces", {
    data: { results },
    isLoading: false,
  });
}

function ownWorkspace(
  id: string,
  name: string,
  organizationId: string,
  organizationName: string,
) {
  return { id, name, organizationId, organizationName };
}

function renderSwitcher(
  presentation: "bar" | "sheet" = "bar",
  workspaceId = "ws-current",
) {
  return render(
    <SidebarProvider>
      <WorkspaceSwitcher
        orgId="org1"
        workspaceId={workspaceId}
        presentation={presentation}
      />
    </SidebarProvider>,
  );
}

function openMenu() {
  const trigger = screen.getByRole("button", { name: /Acme/ });
  fireEvent.pointerDown(trigger, { button: 0, pointerId: 1 });
  fireEvent.pointerUp(trigger, { button: 0, pointerId: 1 });
  fireEvent.click(trigger, { button: 0 });
  return screen.getByRole("menu");
}

beforeEach(() => {
  state.reads.clear();
  state.mutate.mockReset();
  state.actor = "workspace-owner";
});

describe.each(["bar", "sheet"] as const)(
  "WorkspaceSwitcher (%s presentation)",
  (presentation) => {
    it("groups own Workspaces by Organization, sorted by name, with the current one open", () => {
      seedCurrent({ workspaceId: "ws-m" });
      seedOwn([
        ownWorkspace("ws-r", "Research", "org-globex", "Globex"),
        ownWorkspace("ws-s", "Sales", "org-acme", "Acme"),
        ownWorkspace("ws-m", "Marketing", "org-acme", "Acme"),
        ownWorkspace("ws-a", "Alpha", "org-globex", "Globex"),
      ]);
      renderSwitcher(presentation, "ws-m");

      const menu = openMenu();
      expect(
        within(menu)
          .getAllByRole("menuitem")
          .map((item) => item.textContent?.trim()),
      ).toEqual(["Marketing", "Sales", "Alpha", "Research"]);

      const acme = within(menu).getByText("Acme");
      const globex = within(menu).getByText("Globex");
      expect(
        acme.compareDocumentPosition(globex) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();

      const current = within(menu).getByRole("menuitem", { name: "Marketing" });
      expect(current).toHaveAttribute("aria-current", "page");
      expect(current).toHaveAttribute("href", "/org-acme/workspace/ws-m");
      /* eslint-disable testing-library/no-node-access */
      expect(current.querySelector(".lucide-folder-open")).not.toBeNull();
      expect(
        within(menu)
          .getByRole("menuitem", { name: "Sales" })
          .querySelector(".lucide-folder-closed"),
      ).not.toBeNull();
      /* eslint-enable testing-library/no-node-access */
    });

    it.each<Actor>(["workspace-owner", "org-member"])(
      "omits the separator and action group for %s with no actions",
      (actor) => {
        state.actor = actor;
        seedCurrent({ workspaceId: "ws-m" });
        seedOwn([ownWorkspace("ws-m", "Marketing", "org-acme", "Acme")]);
        renderSwitcher(presentation, "ws-m");

        const menu = openMenu();
        expect(within(menu).queryByRole("separator")).not.toBeInTheDocument();
        expect(within(menu).getAllByRole("group")).toHaveLength(1);
      },
    );

    it("keeps the list inside the scrollable max-height area and the actions below it", () => {
      state.actor = "org-admin";
      seedCurrent({ workspaceId: "ws-m" });
      seedOwn([ownWorkspace("ws-m", "Marketing", "org-acme", "Acme")]);
      renderSwitcher(presentation, "ws-m");

      const menu = openMenu();
      const list = within(menu).getByTestId("workspace-switcher-list");
      expect(list).toHaveClass(
        "max-h-(--radix-dropdown-menu-content-available-height)",
        "overflow-y-auto",
      );

      const allWorkspaces = within(menu).getByRole("menuitem", {
        name: "All workspaces",
      });
      expect(list).not.toContainElement(allWorkspaces);
      expect(
        list.compareDocumentPosition(allWorkspaces) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });
  },
);

describe("WorkspaceSwitcher states", () => {
  it("keeps the trigger names and shows three skeleton rows while the list loads", () => {
    seedCurrent();
    setRead("users/me/workspaces", { isLoading: true });
    renderSwitcher();

    expect(
      screen.getByRole("button", { name: /Acme\s*\/\s*Marketing/ }),
    ).toBeInTheDocument();

    const menu = openMenu();
    expect(within(menu).getAllByTestId("workspace-skeleton")).toHaveLength(3);
    expect(
      within(menu).getByRole("status", { name: "Loading workspaces" }),
    ).toBeInTheDocument();
  });

  it("shows a ListError with a retry when the list fails, while the trigger keeps the names", () => {
    seedCurrent();
    setRead("users/me/workspaces", {
      error: { status: 500, message: "Server error" },
    });
    renderSwitcher();

    expect(
      screen.getByRole("button", { name: /Acme\s*\/\s*Marketing/ }),
    ).toBeInTheDocument();

    const menu = openMenu();
    expect(
      within(menu).getByText("Failed to load workspaces. Server error"),
    ).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole("button", { name: "Retry" }));
    expect(state.mutate).toHaveBeenCalled();
  });

  it("says an admin owns no Workspaces with a disabled item", () => {
    state.actor = "org-admin";
    seedCurrent();
    seedOwn([]);
    renderSwitcher();

    const item = within(openMenu()).getByRole("menuitem", {
      name: "You don't own any workspaces.",
    });
    expect(item).toHaveAttribute("aria-disabled", "true");
  });

  it("names someone else's Workspace without marking a current row", () => {
    seedCurrent({ workspaceName: "Theirs", workspaceId: "ws-theirs" });
    seedOwn([ownWorkspace("ws-mine", "Mine", "org-acme", "Acme")]);
    renderSwitcher("bar", "ws-theirs");

    expect(
      screen.getByRole("button", { name: /Acme\s*\/\s*Theirs/ }),
    ).toBeInTheDocument();

    const menu = openMenu();
    const mine = within(menu).getByRole("menuitem", { name: "Mine" });
    expect(mine).not.toHaveAttribute("aria-current");
    /* eslint-disable testing-library/no-node-access */
    expect(mine.querySelector(".lucide-folder-closed")).not.toBeNull();
    expect(menu.querySelector(".lucide-folder-open")).toBeNull();
    /* eslint-enable testing-library/no-node-access */
  });
});

describe("WorkspaceSwitcher actions", () => {
  it.each<Actor>(["operator", "org-admin"])(
    "offers %s All workspaces at the current Organization screen",
    (actor) => {
      state.actor = actor;
      seedCurrent();
      seedOwn([]);
      renderSwitcher();

      const menu = openMenu();
      expect(
        within(menu).getByRole("menuitem", { name: "All workspaces" }),
      ).toHaveAttribute("href", "/org1");
      expect(
        within(menu).queryByRole("menuitem", { name: "Switch org" }),
      ).not.toBeInTheDocument();
    },
  );

  it.each<Actor>(["workspace-owner", "org-member"])(
    "hides All workspaces from %s",
    (actor) => {
      state.actor = actor;
      seedCurrent();
      seedOwn([]);
      renderSwitcher();

      expect(
        within(openMenu()).queryByRole("menuitem", {
          name: "All workspaces",
        }),
      ).not.toBeInTheDocument();
    },
  );

  it("keeps Add workspace and Organization settings on the current Organization", () => {
    state.actor = "org-admin";
    seedCurrent();
    seedOwn([]);
    renderSwitcher();

    const menu = openMenu();
    expect(
      within(menu).getByRole("menuitem", { name: /Add workspace/ }),
    ).toHaveAttribute("href", "/org1/create");
    expect(
      within(menu).getByRole("menuitem", { name: "Organization settings" }),
    ).toHaveAttribute("href", "/org1/settings");
  });
});
