import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import {
  organizationMemberUpdateSchema,
  type OrgMemberListItem,
} from "@platypus/schemas";
import {
  authMock,
  swrMock,
  resetFormHarness,
  setupUser,
  stubAcceptedSave,
  stubPendingSave,
  stubRejectedSave,
  toastError,
  toastSuccess,
} from "@/test/form-test-harness";
import { expectSentBodyToMatchSchema, selectOption } from "@/test/test-utils";
import type { Serialized } from "@/lib/api-write";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { MemberEditDialog } from "./member-edit-dialog";

const member = {
  id: "m1",
  role: "member",
  user: { id: "u2", name: "Nina", email: "nina@example.com" },
  isSuperAdmin: false,
} as unknown as Serialized<OrgMemberListItem>;

const onSuccess = vi.fn();

function renderDialog(onOpenChange = vi.fn()) {
  return render(
    <MemberEditDialog
      orgId="org1"
      member={member}
      open
      onOpenChange={onOpenChange}
      onSuccess={onSuccess}
    />,
  );
}

async function changeRoleToAdmin() {
  renderDialog();
  await selectOption(
    screen.getByRole("combobox", { name: "Organization Role" }),
    "Admin",
  );
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
}

beforeEach(() => {
  resetFormHarness();
  onSuccess.mockReset();
});

describe("MemberEditDialog", () => {
  it("submits as a real form and stays open while saving", async () => {
    const { resolve } = stubPendingSave({ id: "m1", role: "admin" });
    const onOpenChange = vi.fn();
    renderDialog(onOpenChange);
    await selectOption(
      screen.getByRole("combobox", { name: "Organization Role" }),
      "Admin",
    );

    const save = screen.getByRole("button", { name: "Save" });
    const form = (save as HTMLButtonElement).form;
    expect(form).toHaveAttribute("novalidate");
    fireEvent.submit(form!);

    expect(
      await screen.findByRole("button", { name: "Saving..." }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await setupUser().keyboard("{Escape}");
    expect(onOpenChange).not.toHaveBeenCalled();

    resolve();
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  });

  it("keeps Save disabled until the role changes", () => {
    renderDialog();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("PATCHes the new role and reports success", async () => {
    const fetchMock = stubAcceptedSave({ id: "m1", role: "admin" });
    await changeRoleToAdmin();

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/members/m1",
      expect.objectContaining({ method: "PATCH" }),
    );
    expect(
      expectSentBodyToMatchSchema(fetchMock, organizationMemberUpdateSchema),
    ).toEqual({ role: "admin" });
    expect(toastSuccess).toHaveBeenCalledWith("Member role updated");
  });

  it("toasts the backend's message on a refusal and stays open", async () => {
    stubRejectedSave("Member not found", 400);
    await changeRoleToAdmin();

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Member not found"),
    );
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
  it("shows a field-mapped refusal inline without a toast", async () => {
    stubRejectedSave([{ path: ["role"], message: "Role is not allowed" }], 400);
    await changeRoleToAdmin();

    expect(await screen.findByText("Role is not allowed")).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("toasts a last-admin refusal and stays open", async () => {
    stubRejectedSave("Cannot demote the last organization admin", 409);
    await changeRoleToAdmin();

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Cannot demote the last organization admin",
      ),
    );
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
