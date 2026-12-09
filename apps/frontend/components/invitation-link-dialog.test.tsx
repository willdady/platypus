import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import type { Invitation } from "@platypus/schemas";
import type { Serialized } from "@/lib/api-write";
import { invitationLink } from "@/lib/routes";
import { setupUser } from "@/test/test-utils";

const copyToClipboard = vi.hoisted(() => vi.fn());
vi.mock("@/lib/clipboard", () => ({ copyToClipboard }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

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

beforeEach(() => vi.clearAllMocks());

function renderDialog(value: Serialized<Invitation> | null) {
  const onOpenChange = vi.fn();
  const onCloseAutoFocus = vi.fn();
  const result = render(
    <InvitationLinkDialog
      invitation={value}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
    />,
  );
  return { ...result, onOpenChange, onCloseAutoFocus };
}

describe("InvitationLinkDialog", () => {
  const link = () => invitationLink(window.location.origin, invitation.token);

  it("shows the link, the address and a copy control", async () => {
    renderDialog(invitation);

    expect(screen.getByDisplayValue(link())).toBeInTheDocument();
    expect(screen.getByText("sam@example.com")).toBeInTheDocument();
    expect(screen.getByText(/sends no email/i)).toBeInTheDocument();
    expect(screen.getByText(/2030/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Copy invitation link" }),
    ).toBeInTheDocument();
  });

  it("copies the link", async () => {
    copyToClipboard.mockResolvedValue(true);
    renderDialog(invitation);

    await setupUser().click(
      screen.getByRole("button", { name: "Copy invitation link" }),
    );

    expect(copyToClipboard).toHaveBeenCalledWith(link());
    expect(toast.success).toHaveBeenCalledWith("Invitation link copied");
  });

  it("selects the link when the copy fails", async () => {
    copyToClipboard.mockResolvedValue(false);
    renderDialog(invitation);

    await setupUser().click(
      screen.getByRole("button", { name: "Copy invitation link" }),
    );

    expect(toast.error).toHaveBeenCalled();
    const input = screen.getByDisplayValue<HTMLInputElement>(link());
    expect(input.selectionEnd! - input.selectionStart!).toBe(link().length);
  });

  it("closes on Done", async () => {
    const { onOpenChange } = renderDialog(invitation);

    await setupUser().click(screen.getByRole("button", { name: "Done" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("lets the caller place focus on close", async () => {
    const { rerender, onCloseAutoFocus } = renderDialog(invitation);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    rerender(
      <InvitationLinkDialog
        invitation={null}
        onOpenChange={vi.fn()}
        onCloseAutoFocus={onCloseAutoFocus}
      />,
    );

    await waitFor(() => expect(onCloseAutoFocus).toHaveBeenCalled());
  });
});
