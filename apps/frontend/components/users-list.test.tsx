import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import {
  authMock,
  authState,
  navigationMock,
  setupUser,
  swrMock,
  mockScopedSWR,
  resetListHarness,
  renderList,
  confirmDialog,
  stubAcceptedSave,
  stubRejectedSave,
  mutate,
  toastSuccess,
  menuItemLabels,
  openRowMenu,
  chooseRowMenuAction,
} from "@/test/list-test-harness";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);
vi.mock("next/navigation", () => navigationMock);

import { UsersList } from "./users-list";
import type { ListedUser } from "./users-list";

const target: ListedUser = {
  id: "u2",
  email: "sam@example.com",
  name: "Sam",
  role: "user",
  emailVerified: true,
  banned: false,
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
};

// why: this route answers { users, total }, not the { results } every other list returns
function renderUsers(users: ListedUser[]) {
  mockScopedSWR(
    { "list-users": { data: { users, total: users.length } } },
    { strict: true },
  );
  return renderList(<UsersList />);
}

async function confirmDelete() {
  await chooseRowMenuAction("Sam", "Delete");
  fireEvent.change(
    screen.getByPlaceholderText("Type 'Delete user' to confirm"),
    { target: { value: "Delete user" } },
  );
  await confirmDialog("Delete user");
}

beforeEach(() => {
  resetListHarness();
  window.history.replaceState(null, "", "/");
});

describe("UsersList pages", () => {
  const mockPages = () =>
    mockScopedSWR(
      {
        "limit=25&offset=0&sortBy=email": {
          data: { users: [target], total: 101 },
        },
        "limit=25&offset=200&sortBy=email": { data: { users: [], total: 101 } },
        "limit=25&offset=100&sortBy=email": {
          data: { users: [{ ...target, id: "u101", name: "Zoe" }], total: 101 },
        },
        "limit=25&offset=25&sortBy=email": {
          data: { users: [{ ...target, id: "u26", name: "Kim" }], total: 101 },
        },
      },
      { strict: true },
    );

  it("moves to the next page and keeps it in the URL", async () => {
    mockPages();
    await renderList(<UsersList />);
    expect(screen.getByText("Page 1 of 5")).toBeInTheDocument();

    await setupUser().click(screen.getByRole("button", { name: "Next page" }));

    expect(window.location.search).toBe("?usersPage=2");
    expect(screen.getByText("Kim")).toBeInTheDocument();
  });

  it("reaches the 101st account, clamping a page past the end", async () => {
    window.history.replaceState(null, "", "?usersPage=9");
    mockPages();
    await renderList(<UsersList />);

    expect(await screen.findByText("Zoe")).toBeInTheDocument();
    expect(screen.getByText("Page 5 of 5")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
  });

  it("falls back a page when the last one empties while the page before still caches the old total", async () => {
    window.history.replaceState(null, "", "?usersPage=2");
    mockScopedSWR(
      {
        "offset=25": { data: { users: [], total: 25 } },
        "offset=0": { data: { users: [target], total: 26 } },
      },
      { strict: true },
    );
    await renderList(<UsersList />);

    expect(await screen.findByText("Sam")).toBeInTheDocument();
    expect(window.location.search).toBe("");
  });

  it("shows no page controls when everyone fits on one page", async () => {
    await renderUsers([target]);

    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });
});

describe("UsersList status badges", () => {
  it("uses the shared success and warning variants", async () => {
    await renderUsers([
      { ...target, id: "v", email: "v@example.com", emailVerified: true },
      {
        ...target,
        id: "u",
        name: "Una",
        email: "u@example.com",
        emailVerified: false,
      },
    ]);

    expect(screen.getByText("Verified")).toHaveClass(
      "bg-success/10",
      "text-success-foreground",
    );
    expect(screen.getByText("Unverified")).toHaveClass(
      "bg-warning/10",
      "text-warning-foreground",
    );
  });
});

describe("UsersList row actions", () => {
  it("puts Change password and Delete in the row's ⋮ menu", async () => {
    await renderUsers([target]);
    await openRowMenu("Sam");

    expect(menuItemLabels()).toEqual(["Change password", "Delete"]);
    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveAttribute(
      "data-variant",
      "destructive",
    );
  });

  it("offers no actions on your own row or another Super Admin's", async () => {
    await renderUsers([
      { ...target, id: "u1" },
      { ...target, id: "u3", name: "Ada", role: "admin" },
    ]);

    expect(
      screen.queryByRole("button", { name: /Actions for/ }),
    ).not.toBeInTheDocument();
  });
});

describe("UsersList delete", () => {
  it("says deleting a User also deletes their owned Workspaces and stops running work", async () => {
    await renderUsers([target]);
    await chooseRowMenuAction("Sam", "Delete");

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/Any Workspace they own is deleted too/);
    expect(dialog).toHaveTextContent(
      /stopping any running Session reply, Trigger run or A2A task in it first/,
    );
  });

  it("deletes through the request module, and revalidates without a success toast", async () => {
    const fetchMock = stubAcceptedSave();

    await renderUsers([target]);
    await confirmDelete();

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/auth/admin/remove-user",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ userId: "u2" }),
      }),
    );
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("surfaces the backend's reason inline and does not revalidate when delete is refused", async () => {
    stubRejectedSave("User owns resources", 409);

    await renderUsers([target]);
    await confirmDelete();

    expect(await screen.findByText("User owns resources")).toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Delete user" }),
    ).toBeInTheDocument();
  });
});

describe("UsersList table states", () => {
  it("shows the empty state when no users came back", async () => {
    await renderUsers([]);

    expect(screen.getByText("No users yet")).toBeInTheDocument();
  });

  it("surfaces a failed read rather than rendering an empty list", async () => {
    mockScopedSWR(
      { "list-users": { error: new Error("500") } },
      { strict: true },
    );
    await renderList(<UsersList />);

    expect(screen.getByText(/Failed to load users/)).toBeInTheDocument();
  });

  it("keeps the rows already read when a revalidation fails", async () => {
    mockScopedSWR(
      {
        "list-users": {
          data: { users: [target], total: 1 },
          error: { status: 500, message: "Server error" },
        },
      },
      { strict: true },
    );
    await renderList(<UsersList />);

    expect(screen.getByText("Sam")).toBeInTheDocument();
    expect(screen.queryByText(/Failed to load users/)).not.toBeInTheDocument();
  });

  it("shows the loading state while the read is in flight", async () => {
    mockScopedSWR({ "list-users": { isLoading: true } }, { strict: true });
    await renderList(<UsersList />);

    expect(
      screen.getByRole("status", { name: "Loading users" }),
    ).toHaveAttribute("aria-busy", "true");
    expect(
      screen.getByRole("columnheader", { name: "Created" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("No users yet")).not.toBeInTheDocument();
  });
});

describe("UsersList session gate", () => {
  it("makes no request until the session has settled", async () => {
    authState.user = null;
    authState.isPending = true;
    // why: strict with nothing registered, so any non-null key would throw
    mockScopedSWR({}, { strict: true });
    await renderList(<UsersList />);

    expect(
      screen.getByRole("status", { name: "Loading users" }),
    ).toBeInTheDocument();
  });
});
