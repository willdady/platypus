import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { Invitation } from "@platypus/schemas";
import type { Serialized } from "@/lib/api-write";
import { invitationLink } from "@/lib/routes";
import { setupUser } from "@/test/test-utils";

const copyWithToast = vi.hoisted(() => vi.fn());
vi.mock("@/lib/clipboard", () => ({ copyWithToast }));

import { InvitationLinkDialog } from "./invitation-link-dialog";

const invitation = {
  id: "inv1",
  email: "sam@example.com",
  organizationId: "org1",
  invitedBy: null,
  status: "pending",
  token: "tok-1",
  // why: midday UTC so the local-timezone date stays in 2030 everywhere
  expiresAt: "2030-06-15T12:00:00.000Z",
  createdAt: "2029-12-01T00:00:00.000Z",
} as Serialized<Invitation>;

beforeEach(() => copyWithToast.mockReset());

function renderPage(value: Serialized<Invitation> | null) {
  const onOpenChange = vi.fn();
  const result = render(
    <>
      <button type="button">Create invitation</button>
      <InvitationLinkDialog invitation={value} onOpenChange={onOpenChange} />
    </>,
  );
  return { ...result, onOpenChange };
}

describe("InvitationLinkDialog", () => {
  it("shows the link, the address and a copy control", async () => {
    renderPage(invitation);

    expect(
      screen.getByDisplayValue(
        invitationLink(window.location.origin, invitation.token),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("sam@example.com")).toBeInTheDocument();
    expect(screen.getByText(/sends no email/i)).toBeInTheDocument();
    expect(screen.getByText(/2030/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Copy invitation link" }),
    ).toBeInTheDocument();
  });

  it("copies the link", async () => {
    renderPage(invitation);

    await setupUser().click(
      screen.getByRole("button", { name: "Copy invitation link" }),
    );

    expect(copyWithToast).toHaveBeenCalledWith(
      invitationLink(window.location.origin, invitation.token),
      "Invitation link copied",
      "Could not copy the invitation link",
    );
  });

  it("closes on Done", async () => {
    const { onOpenChange } = renderPage(invitation);

    await setupUser().click(screen.getByRole("button", { name: "Done" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  // why: the dialog has no trigger, so closing must not drop focus to the body
  it("returns focus to the element that opened it", async () => {
    const { rerender } = renderPage(null);
    const opener = screen.getByRole("button", { name: "Create invitation" });
    opener.focus();

    rerender(
      <>
        <button type="button">Create invitation</button>
        <InvitationLinkDialog invitation={invitation} onOpenChange={vi.fn()} />
      </>,
    );
    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    rerender(
      <>
        <button type="button">Create invitation</button>
        <InvitationLinkDialog invitation={null} onOpenChange={vi.fn()} />
      </>,
    );

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(opener).toHaveFocus();
  });
});
