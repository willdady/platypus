import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import {
  workspaceTransferSchema,
  type OrgMemberListItem,
} from "@platypus/schemas";
import {
  authMock,
  mockScopedSWR,
  mutate,
  renderList,
  resetListHarness,
  stubAcceptedSave,
  stubRejectedSave,
  swrMock,
  toastError,
  toastSuccess,
} from "@/test/list-test-harness";
import {
  expectSentBodyToMatchSchema,
  revalidatedKeys,
  selectOption,
  stubPendingSave,
} from "@/test/test-utils";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { TransferWorkspaceAction } from "./transfer-workspace-dialog";
import type { Serialized } from "@/lib/api-write";

function memberOf(id: string, name: string, isBanned = false) {
  return {
    id: `m-${id}`,
    userId: id,
    role: "member",
    user: { id, name, email: `${id}@example.com` },
    isSuperAdmin: false,
    isBanned,
  } as Serialized<OrgMemberListItem>;
}

const workspace = {
  id: "ws-1",
  name: "Support",
  ownerId: "u-old",
  organizationId: "org1",
};
function renderAction() {
  return renderList(
    <TransferWorkspaceAction orgId="org1" workspaceId="ws-1" />,
  );
}

beforeEach(() => resetListHarness());

describe("TransferWorkspaceAction", () => {
  it("is disabled with an invite hint when nobody can receive the Workspace", async () => {
    mockScopedSWR(
      {
        "/workspaces/ws-1": { data: workspace },
        "/members": [memberOf("u-old", "Olive"), memberOf("u-b", "Bea", true)],
      },
      { strict: true },
    );
    await renderAction();

    expect(screen.getByRole("button", { name: "Transfer" })).toBeDisabled();
    expect(
      screen.getByRole("link", { name: "Invite someone" }),
    ).toBeInTheDocument();
  });

  it("confirms the consequences, then transfers to the chosen member", async () => {
    mockScopedSWR(
      {
        "/workspaces/ws-1": { data: workspace },
        "/members": [memberOf("u-old", "Olive"), memberOf("u-new", "Nina")],
      },
      { strict: true },
    );
    const fetchMock = stubAcceptedSave(workspace);
    await renderAction();

    fireEvent.click(screen.getByRole("button", { name: "Transfer" }));
    await selectOption(
      screen.getByRole("combobox", { name: "New owner" }),
      "Nina (u-new@example.com)",
    );
    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(
      screen.getByText(/Olive loses access immediately/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Every Trigger is switched off/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Boards, cards and Sandbox files are kept/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Owner-managed MCP servers are switched off/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/providers keep their keys/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Owner-managed providers/),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Transfer" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Workspace transferred"),
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://test/organizations/org1/workspaces/ws-1/transfer");
    expect(init.method).toBe("POST");
    expect(
      expectSentBodyToMatchSchema(fetchMock, workspaceTransferSchema),
    ).toEqual({
      newOwnerId: "u-new",
      keepHistory: true,
    });
    expect(
      revalidatedKeys(mutate, ["http://test/users/me/workspaces"]),
    ).toEqual(["http://test/users/me/workspaces"]);
  });

  it("shows the members read failure with a retry instead of hiding the action", async () => {
    mockScopedSWR(
      {
        "/workspaces/ws-1": { data: workspace },
        "/members": { error: new Error("500") },
      },
      { strict: true },
    );
    await renderAction();

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Failed to load members/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mutate).toHaveBeenCalled();
  });

  it("stays open while the transfer is pending", async () => {
    mockScopedSWR(
      {
        "/workspaces/ws-1": { data: workspace },
        "/members": [memberOf("u-old", "Olive"), memberOf("u-new", "Nina")],
      },
      { strict: true },
    );
    await renderAction();
    fireEvent.click(screen.getByRole("button", { name: "Transfer" }));
    await selectOption(
      screen.getByRole("combobox", { name: "New owner" }),
      "Nina (u-new@example.com)",
    );
    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    const { resolve } = stubPendingSave(workspace);
    fireEvent.click(screen.getByRole("button", { name: "Transfer" }));

    expect(
      await screen.findByRole("button", { name: "Transferring..." }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    resolve();
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Workspace transferred"),
    );
  });

  it("shows a field-mapped refusal on the recipient field, without a toast", async () => {
    mockScopedSWR(
      {
        "/workspaces/ws-1": { data: workspace },
        "/members": [memberOf("u-old", "Olive"), memberOf("u-new", "Nina")],
      },
      { strict: true },
    );
    stubRejectedSave([{ path: ["newOwnerId"], message: "Not eligible" }], 400);
    await renderAction();

    fireEvent.click(screen.getByRole("button", { name: "Transfer" }));
    await selectOption(
      screen.getByRole("combobox", { name: "New owner" }),
      "Nina (u-new@example.com)",
    );
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Transfer" }));

    expect(await screen.findByText("Not eligible")).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("clears a stale field error when the dialog reopens", async () => {
    mockScopedSWR(
      {
        "/workspaces/ws-1": { data: workspace },
        "/members": [memberOf("u-old", "Olive"), memberOf("u-new", "Nina")],
      },
      { strict: true },
    );
    stubRejectedSave([{ path: ["newOwnerId"], message: "Not eligible" }], 400);
    await renderAction();

    fireEvent.click(screen.getByRole("button", { name: "Transfer" }));
    await selectOption(
      screen.getByRole("combobox", { name: "New owner" }),
      "Nina (u-new@example.com)",
    );
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Transfer" }));
    expect(await screen.findByText("Not eligible")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Transfer" }));
    expect(screen.queryByText("Not eligible")).not.toBeInTheDocument();
  });
});
