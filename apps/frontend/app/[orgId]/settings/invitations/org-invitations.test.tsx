import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { InvitationListItem } from "@platypus/schemas";
import {
  authMock,
  swrMock,
  mockScopedSWR,
  resetListHarness,
  renderList,
  mutate,
  navigationMock,
  setupUser,
  stubAcceptedSave,
  stubRejectedSave,
  toastError,
  toastSuccess,
  menuItemLabels,
  openRowMenu,
  chooseRowMenuAction,
} from "@/test/list-test-harness";
import { invitationLink } from "@/lib/routes";
import { formatDate } from "@/lib/format-date";

const copyWithToast = vi.hoisted(() => vi.fn());
vi.mock("@/lib/clipboard", () => ({ copyWithToast }));

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  ...navigationMock,
  useParams: () => ({ orgId: "org1" }),
}));

import OrgInvitationsPage from "./org-invitations";

const invitation = {
  id: "inv1",
  email: "sam@example.com",
  workspaceName: "Ops",
  status: "pending",
  token: "tok-1",
  expiresAt: new Date("2030-01-01").toISOString(),
} as unknown as InvitationListItem;

beforeEach(() => {
  resetListHarness();
  copyWithToast.mockReset();
  mockScopedSWR({ "/invitations": [invitation] });
});

async function confirmDelete() {
  await renderList(<OrgInvitationsPage />);
  await chooseRowMenuAction("sam@example.com", "Delete");
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  return dialog;
}

describe("OrgInvitationsPage failed read", () => {
  it("shows a failed read as an error with a retry, not an empty table", async () => {
    mockScopedSWR({
      "/invitations": { error: { status: 500, message: "Server error" } },
      "/blueprints": [],
    });
    await renderList(<OrgInvitationsPage />);

    expect(
      screen.getByText("Failed to load invitations. Server error"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText("No invitations yet")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mutate).toHaveBeenCalled();
  });

  it("keeps showing cached rows when a revalidation fails", async () => {
    mockScopedSWR({
      "/invitations": {
        data: { results: [invitation] },
        error: { status: 500, message: "Server error" },
      },
      "/blueprints": [],
    });
    await renderList(<OrgInvitationsPage />);

    expect(screen.getByText("sam@example.com")).toBeInTheDocument();
    expect(
      screen.queryByText(/Failed to load invitations/),
    ).not.toBeInTheDocument();
  });

  it("keeps the invitation form usable while the list failed to read", async () => {
    mockScopedSWR({
      "/invitations": { error: { status: 500, message: "Server error" } },
      "/blueprints": [],
    });
    await renderList(<OrgInvitationsPage />);

    expect(screen.getByLabelText("Email")).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Create invitation" }),
    ).toBeInTheDocument();
  });
});

describe("OrgInvitationsPage empty list", () => {
  it("says no invitations exist yet", async () => {
    mockScopedSWR({ "/invitations": [], "/blueprints": [] });
    await renderList(<OrgInvitationsPage />);

    expect(screen.getByText("No invitations yet")).toBeInTheDocument();
  });
});

describe("OrgInvitationsPage row actions", () => {
  it("offers Delete only in a pending invitation's ⋮ menu", async () => {
    await renderList(<OrgInvitationsPage />);
    await openRowMenu("sam@example.com");

    expect(menuItemLabels()).toEqual(["Delete"]);
    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveAttribute(
      "data-variant",
      "destructive",
    );
  });

  it("offers only Delete once the invitation is no longer pending", async () => {
    mockScopedSWR({
      "/invitations": [{ ...invitation, status: "accepted" }],
    });
    await renderList(<OrgInvitationsPage />);
    await openRowMenu("sam@example.com");

    expect(menuItemLabels()).toEqual(["Delete"]);
  });
});

describe("OrgInvitationsPage copy link on the row", () => {
  it("copies a pending invitation's link from the row itself", async () => {
    await renderList(<OrgInvitationsPage />);

    await setupUser().click(
      screen.getByRole("button", {
        name: "Copy invitation link for sam@example.com",
      }),
    );

    expect(copyWithToast).toHaveBeenCalledWith(
      invitationLink(window.location.origin, "tok-1"),
      "Invitation link copied",
      "Could not copy the invitation link",
    );
  });

  it("shows no copy button once the invitation is no longer pending", async () => {
    mockScopedSWR({
      "/invitations": [{ ...invitation, status: "accepted" }],
    });
    await renderList(<OrgInvitationsPage />);

    expect(
      screen.queryByRole("button", {
        name: "Copy invitation link for sam@example.com",
      }),
    ).not.toBeInTheDocument();
  });
});

describe("OrgInvitationsPage link dialog after create", () => {
  const created = {
    ...invitation,
    id: "inv2",
    status: "pending",
    token: "new-token",
    expiresAt: new Date("2030-02-01").toISOString(),
  };

  async function createInvitation() {
    stubAcceptedSave(created, 201);
    await renderList(<OrgInvitationsPage />);
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: created.email },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create invitation" }));
    return screen.findByRole("dialog");
  }

  it("opens the link, the invited address, the expiry and the no-email statement", async () => {
    const dialog = await createInvitation();

    expect(
      within(dialog).getByDisplayValue(
        invitationLink(window.location.origin, "new-token"),
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/sends no email/i)).toBeInTheDocument();
    expect(within(dialog).getByText("sam@example.com")).toBeInTheDocument();
    expect(
      within(dialog).getByText(formatDate(created.expiresAt)),
    ).toBeInTheDocument();
  });

  it("copies the link from inside the dialog and closes on Done", async () => {
    const dialog = await createInvitation();

    await setupUser().click(
      within(dialog).getByRole("button", { name: "Copy invitation link" }),
    );
    expect(copyWithToast).toHaveBeenCalledWith(
      invitationLink(window.location.origin, "new-token"),
      "Invitation link copied",
      "Could not copy the invitation link",
    );

    await setupUser().click(
      within(dialog).getByRole("button", { name: "Done" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("keeps the new row and revalidates the list", async () => {
    await createInvitation();

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(toastSuccess).toHaveBeenCalledWith("Invitation created");
  });
});

describe("OrgInvitationsPage delete", () => {
  it("deletes an invitation and rereads the list without a success toast", async () => {
    const fetchMock = stubAcceptedSave({});
    await confirmDelete();

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/invitations/inv1",
      expect.objectContaining({ method: "DELETE" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("keeps a refused delete in the dialog, with the backend's message", async () => {
    stubRejectedSave("Invitation already accepted", 409);
    const dialog = await confirmDelete();

    expect(
      await within(dialog).findByText("Invitation already accepted"),
    ).toBeVisible();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();
  });
});
