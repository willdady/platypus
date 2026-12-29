import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import {
  authMock,
  swrMock,
  mockScopedSWR,
  resetListHarness,
  renderList,
  stubAcceptedSave,
  stubRejectedSave,
  mutate,
  toastError,
  toastSuccess,
  menuItemLabels,
  openRowMenu,
  chooseRowMenuAction,
} from "@/test/list-test-harness";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { formatDate, formatDateTime } from "@/lib/format-date";
import { OrgA2aEndpointsList } from "./org-a2a-endpoints-list";

function endpoint(over: Record<string, unknown> = {}) {
  return {
    id: "ep-1",
    name: "Support desk",
    enabled: true,
    agentId: "agent-1",
    agentName: "Helper",
    agentArchived: false,
    workspaceId: "ws-1",
    workspaceName: "Support",
    ownerId: "user-1",
    ownerName: "Dana Owner",
    createdAt: "2026-09-01T10:00:00.000Z",
    tokens: [
      {
        id: "tok-1",
        endpointId: "ep-1",
        name: "Telegram",
        createdAt: "2026-09-02T10:00:00.000Z",
        tokenStatus: "expiring",
        tokenCreatedAt: "2026-07-01T10:00:00.000Z",
        tokenExpiresAt: "2026-10-15T10:00:00.000Z",
        lastUsedAt: null,
        lastRejectedAt: "2026-09-28T10:00:00.000Z",
      },
    ],
    ...over,
  };
}

async function revoke(actionsFor: string, label: string) {
  await chooseRowMenuAction(actionsFor, label);
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: label }));
}

beforeEach(resetListHarness);

describe("OrgA2aEndpointsList", () => {
  it("lists each endpoint with its Agent, Workspace and Owner, and its tokens beneath", async () => {
    mockScopedSWR(
      { "/a2a/endpoints": [endpoint({ enabled: false })] },
      { strict: true },
    );
    await renderList(<OrgA2aEndpointsList orgId="org1" />);

    const [, endpointRow, tokenRow] = screen.getAllByRole("row");
    expect(within(endpointRow).getByText("Support desk")).toBeInTheDocument();
    expect(within(endpointRow).getByText("Agent: Helper")).toBeInTheDocument();
    expect(within(endpointRow).getByText("Support")).toBeInTheDocument();
    expect(within(endpointRow).getByText("Dana Owner")).toBeInTheDocument();
    const badge = within(endpointRow).getByText("Disabled");
    // why: the badge's Pause icon is decorative, so no accessible query sees it
    // eslint-disable-next-line testing-library/no-node-access
    expect(badge.querySelector("svg")).not.toBeNull();
    expect(within(tokenRow).getByText("Telegram")).toBeInTheDocument();
    expect(within(tokenRow).getByText("Expiring soon")).toBeInTheDocument();
    expect(within(tokenRow).getByText("Never")).toBeInTheDocument();
  });

  it("says Agent archived beside an archived Agent's endpoint", async () => {
    mockScopedSWR(
      { "/a2a/endpoints": [endpoint({ agentArchived: true })] },
      { strict: true },
    );
    await renderList(<OrgA2aEndpointsList orgId="org1" />);

    const [, endpointRow] = screen.getAllByRole("row");
    expect(within(endpointRow).getByText("Agent archived")).toBeInTheDocument();
  });

  it("shows each token time as a date, with its time of day on hover", async () => {
    mockScopedSWR({ "/a2a/endpoints": [endpoint()] }, { strict: true });
    await renderList(<OrgA2aEndpointsList orgId="org1" />);

    const [, , tokenRow] = screen.getAllByRole("row");
    for (const at of [
      "2026-09-02T10:00:00.000Z",
      "2026-10-15T10:00:00.000Z",
      "2026-09-28T10:00:00.000Z",
    ]) {
      const time = within(tokenRow).getByText(formatDate(at));
      expect(time).toHaveAttribute("datetime", at);
      expect(time).toHaveAttribute("title", formatDateTime(at));
    }
  });

  it("badges only a token that needs attention, not an active one", async () => {
    const active = endpoint();
    active.tokens[0].tokenStatus = "active";
    mockScopedSWR({ "/a2a/endpoints": [active] }, { strict: true });
    await renderList(<OrgA2aEndpointsList orgId="org1" />);

    expect(
      screen.getByRole("columnheader", { name: "Expires" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Active")).not.toBeInTheDocument();
  });

  it("puts the endpoint's revoke in its ⋮ menu, with nothing that edits", async () => {
    mockScopedSWR({ "/a2a/endpoints": [endpoint()] }, { strict: true });
    await renderList(<OrgA2aEndpointsList orgId="org1" />);
    await openRowMenu("Support desk");

    expect(menuItemLabels()).toEqual(["Revoke endpoint"]);
    expect(
      screen.getByRole("menuitem", { name: "Revoke endpoint" }),
    ).toHaveAttribute("data-variant", "destructive");
  });

  it("puts the token's revoke in its own row's ⋮ menu", async () => {
    mockScopedSWR({ "/a2a/endpoints": [endpoint()] }, { strict: true });
    await renderList(<OrgA2aEndpointsList orgId="org1" />);
    await openRowMenu("Telegram");

    expect(menuItemLabels()).toEqual(["Revoke token"]);
    expect(
      screen.getByRole("menuitem", { name: "Revoke token" }),
    ).toHaveAttribute("data-variant", "destructive");
  });

  it("revokes an endpoint through the Org route and revalidates", async () => {
    const fetchMock = stubAcceptedSave({ message: "A2A endpoint revoked" });
    mockScopedSWR({ "/a2a/endpoints": [endpoint()] }, { strict: true });
    await renderList(<OrgA2aEndpointsList orgId="org1" />);

    await revoke("Support desk", "Revoke endpoint");

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/a2a/endpoints/ep-1",
      expect.objectContaining({ method: "DELETE" }),
    );
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("revokes the token value the row showed through the Org route and revalidates", async () => {
    const fetchMock = stubAcceptedSave({ message: "A2A token revoked" });
    mockScopedSWR({ "/a2a/endpoints": [endpoint()] }, { strict: true });
    await renderList(<OrgA2aEndpointsList orgId="org1" />);

    await revoke("Telegram", "Revoke token");

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/a2a/endpoints/ep-1/tokens/tok-1?tokenCreatedAt=2026-07-01T10%3A00%3A00.000Z",
      expect.objectContaining({ method: "DELETE" }),
    );
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("keeps a refused revoke in the dialog and still revalidates", async () => {
    stubRejectedSave("Token was regenerated since it was shown", 409);
    mockScopedSWR({ "/a2a/endpoints": [endpoint()] }, { strict: true });
    await renderList(<OrgA2aEndpointsList orgId="org1" />);

    await revoke("Telegram", "Revoke token");

    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText(
        "Token was regenerated since it was shown",
      ),
    ).toBeVisible();
    expect(toastError).not.toHaveBeenCalled();
    await waitFor(() => expect(mutate).toHaveBeenCalled());
  });

  it("says so when no Workspace has one", async () => {
    mockScopedSWR({ "/a2a/endpoints": [] }, { strict: true });
    await renderList(<OrgA2aEndpointsList orgId="org1" />);

    expect(
      screen.getByText(/A Workspace Owner creates one in Workspace settings/),
    ).toBeInTheDocument();
  });
});
