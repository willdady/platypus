import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import {
  organizationMemberRemoveSchema,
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
  stubSaveSequence,
  setupUser,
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

import { RemoveMemberDialog } from "./remove-member-dialog";
import type { Serialized } from "@/lib/api-write";

function memberOf(
  id: string,
  name: string,
  extra: Partial<Serialized<OrgMemberListItem>> = {},
): Serialized<OrgMemberListItem> {
  return {
    id: `m-${id}`,
    organizationId: "org1",
    userId: id,
    role: "member",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    user: { id, name, email: `${id}@example.com` },
    isSuperAdmin: false,
    isBanned: false,
    ...extra,
  };
}

const olive = memberOf("u-old", "Olive");
const nina = memberOf("u-new", "Nina");
const bea = memberOf("u-banned", "Bea", { isBanned: true });

function workspace(id: string, name: string, ownerId = "u-old") {
  return {
    id,
    name,
    ownerId,
    organizationId: "org1",
  };
}

const onSuccess = vi.fn();
function renderDialog(
  members: Serialized<OrgMemberListItem>[],
  onOpenChange: (open: boolean) => void = () => {},
) {
  return renderList(
    <RemoveMemberDialog
      orgId="org1"
      member={olive}
      members={members}
      open
      onOpenChange={onOpenChange}
      onSuccess={onSuccess}
    />,
  );
}

function removeButton() {
  return screen.getByRole("button", { name: "Remove" });
}
function actionFor(name: string) {
  return screen.getByRole("combobox", { name: `Action for ${name}` });
}
function sentBody(fetchMock: ReturnType<typeof stubAcceptedSave>) {
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return {
    url,
    method: init.method,
    body: expectSentBodyToMatchSchema(
      fetchMock,
      organizationMemberRemoveSchema,
    ),
  };
}

beforeEach(() => {
  resetListHarness();
  onSuccess.mockReset();
});

describe("RemoveMemberDialog", () => {
  it("ignores Escape while the removal is pending", async () => {
    mockScopedSWR({ "/workspaces": [] }, { strict: true });
    const { resolve } = stubPendingSave();
    const onOpenChange = vi.fn();
    await renderDialog([olive, nina], onOpenChange);

    const remove = removeButton();
    fireEvent.click(remove);

    expect(remove).toHaveTextContent("Removing...");
    await setupUser().keyboard("{Escape}");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    resolve();
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  });

  it("keeps a last-admin refusal inline and stays open", async () => {
    mockScopedSWR({ "/workspaces": [] }, { strict: true });
    stubRejectedSave("Cannot remove the last organization admin", 409);
    await renderDialog([olive, nina]);

    fireEvent.click(removeButton());

    expect(
      await screen.findByText("Cannot remove the last organization admin"),
    ).toBeVisible();
    expect(toastError).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("clears a refusal when the removal is retried", async () => {
    mockScopedSWR({ "/workspaces": [] }, { strict: true });
    stubSaveSequence(
      { status: 409, body: { error: "Cannot remove the last admin" } },
      { status: 200, body: { message: "ok" } },
    );
    await renderDialog([olive, nina]);

    fireEvent.click(removeButton());
    expect(
      await screen.findByText("Cannot remove the last admin"),
    ).toBeVisible();

    fireEvent.click(removeButton());
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(
      screen.queryByText("Cannot remove the last admin"),
    ).not.toBeInTheDocument();
  });

  it("shows a loading placeholder while the owned Workspaces load", async () => {
    mockScopedSWR({ "/workspaces": { isLoading: true } }, { strict: true });
    await renderDialog([olive, nina]);

    expect(
      screen.getByRole("status", { name: "Loading workspaces" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/They own/)).not.toBeInTheDocument();
    expect(removeButton()).toBeDisabled();
  });

  it("shows a retryable error when the Workspaces read fails", async () => {
    mockScopedSWR(
      { "/workspaces": { error: new Error("Workspaces are unavailable") } },
      { strict: true },
    );
    await renderDialog([olive, nina]);

    expect(
      screen.getByText(
        /Failed to load workspaces\. Workspaces are unavailable/,
      ),
    ).toBeVisible();
    expect(removeButton()).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mutate).toHaveBeenCalled();
  });

  it("is a plain confirmation for a member who owns no Workspaces, and never claims to delete any", async () => {
    mockScopedSWR(
      { "/workspaces": [workspace("ws-x", "Nina's", "u-new")] },
      { strict: true },
    );
    const fetchMock = stubAcceptedSave({ message: "ok" });
    await renderDialog([olive, nina]);

    expect(screen.queryByText(/delete all/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    fireEvent.click(removeButton());

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(sentBody(fetchMock)).toEqual({
      url: "http://test/organizations/org1/members/m-u-old",
      method: "DELETE",
      body: { workspaces: [] },
    });
  });

  it("requires a choice for every Workspace the member owns before removing", async () => {
    mockScopedSWR(
      {
        "/workspaces": [workspace("ws-a", "Alpha"), workspace("ws-b", "Beta")],
      },
      { strict: true },
    );
    const fetchMock = stubAcceptedSave({ message: "ok" });
    await renderDialog([olive, nina]);

    expect(removeButton()).toBeDisabled();
    await selectOption(actionFor("Alpha"), "Transfer");
    expect(removeButton()).toBeDisabled();
    await selectOption(
      screen.getByRole("combobox", { name: "New owner" }),
      "Nina (u-new@example.com)",
    );
    expect(removeButton()).toBeDisabled();
    await selectOption(actionFor("Beta"), "Delete");
    expect(removeButton()).toBeEnabled();

    fireEvent.click(removeButton());

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(sentBody(fetchMock).body).toEqual({
      workspaces: [
        {
          workspaceId: "ws-a",
          action: "transfer",
          newOwnerId: "u-new",
          keepHistory: true,
        },
        { workspaceId: "ws-b", action: "delete" },
      ],
    });
    expect(
      revalidatedKeys(mutate, ["http://test/users/me/workspaces"]),
    ).toEqual(["http://test/users/me/workspaces"]);
  });

  it("copies the first Workspace's choices to the rest with apply to all", async () => {
    mockScopedSWR(
      {
        "/workspaces": [workspace("ws-a", "Alpha"), workspace("ws-b", "Beta")],
      },
      { strict: true },
    );
    const fetchMock = stubAcceptedSave({ message: "ok" });
    await renderDialog([olive, nina]);

    await selectOption(actionFor("Alpha"), "Transfer");
    await selectOption(
      screen.getByRole("combobox", { name: "New owner" }),
      "Nina (u-new@example.com)",
    );
    fireEvent.click(screen.getByRole("switch", { name: "Keep history" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply to all" }));
    fireEvent.click(removeButton());

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(sentBody(fetchMock).body.workspaces).toEqual(
      ["ws-a", "ws-b"].map((workspaceId) => ({
        workspaceId,
        action: "transfer",
        newOwnerId: "u-new",
        keepHistory: false,
      })),
    );
  });

  it("names each select for what it decides, keeping the Workspace name as its visible label", async () => {
    mockScopedSWR(
      {
        "/workspaces": [workspace("ws-a", "Alpha"), workspace("ws-b", "Beta")],
      },
      { strict: true },
    );
    await renderDialog([olive, nina]);

    expect(
      screen.getByRole("combobox", { name: "Action for Alpha" }),
    ).toBeVisible();
    expect(
      screen.getByRole("combobox", { name: "Action for Beta" }),
    ).toBeVisible();
    expect(screen.getByText("Alpha")).toBeVisible();
    expect(screen.getByText("Beta")).toBeVisible();
    expect(screen.getByRole("group", { name: "Alpha" })).toBeVisible();
    expect(screen.getByRole("group", { name: "Beta" })).toBeVisible();
  });

  it("offers only Delete when nobody can receive a transfer", async () => {
    mockScopedSWR(
      { "/workspaces": [workspace("ws-a", "Alpha")] },
      { strict: true },
    );
    await renderDialog([olive, bea]);

    fireEvent.keyDown(actionFor("Alpha"), { key: "ArrowDown" });
    expect(
      await screen.findByRole("option", { name: "Delete" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "Transfer" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Invite someone/)).toBeInTheDocument();
  });
});
