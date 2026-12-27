import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import {
  authMock,
  swrMock,
  mockScopedSWR,
  resetListHarness,
  renderList,
  stubAcceptedSave,
  stubRejectedSave,
  toastError,
  mutate,
} from "@/test/list-test-harness";
import { orgGateAccessUpdateSchema } from "@platypus/schemas";
import { expectSentBodyToMatchSchema, selectOption } from "@/test/test-utils";
import { elsewhereClicked, GuardLink } from "@/test/unsaved-changes-harness";
import { UnsavedChangesProvider } from "./unsaved-changes-guard";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { OrgA2aAccess, OrgInboundTriggerAccess } from "./org-gate-access";

function workspace(over: Record<string, unknown> = {}) {
  return {
    id: "ws-1",
    name: "Support",
    ownerName: "Dana Owner",
    allowed: false,
    count: 0,
    ...over,
  };
}

function access(over: Record<string, unknown> = {}) {
  return {
    data: {
      gate: "all",
      workspaces: [
        workspace({ count: 2 }),
        workspace({ id: "ws-2", name: "Billing" }),
      ],
      ...over,
    },
  };
}

function sentBody(fetchMock: ReturnType<typeof stubAcceptedSave>) {
  return expectSentBodyToMatchSchema(fetchMock, orgGateAccessUpdateSchema);
}

function renderGuarded(ui: ReactElement) {
  return renderList(
    <UnsavedChangesProvider>
      {ui}
      <GuardLink />
    </UnsavedChangesProvider>,
  );
}

beforeEach(() => {
  resetListHarness();
  elsewhereClicked.mockReset();
});

describe("OrgInboundTriggerAccess", () => {
  it("lists no workspaces unless Selected workspaces is chosen", async () => {
    mockScopedSWR({ "/inbound-triggers/access": access() }, { strict: true });
    await renderList(<OrgInboundTriggerAccess orgId="org1" />);

    expect(screen.getByRole("combobox")).toHaveTextContent("All workspaces");
    expect(screen.queryByText("Allowed workspaces")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("shows each workspace's switch under Selected workspaces", async () => {
    mockScopedSWR(
      {
        "/inbound-triggers/access": access({
          gate: "selected",
          workspaces: [workspace({ allowed: true })],
        }),
      },
      { strict: true },
    );
    await renderList(<OrgInboundTriggerAccess orgId="org1" />);

    expect(screen.getByText("Allowed workspaces")).toBeInTheDocument();
    expect(screen.getByText("Dana Owner")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Allow Support" })).toBeChecked();
  });

  it("warns about a workspace with Inbound Triggers that would be cut off, then saves the gate and switches in one call", async () => {
    const fetchMock = stubAcceptedSave(access().data);
    mockScopedSWR({ "/inbound-triggers/access": access() }, { strict: true });
    await renderList(<OrgInboundTriggerAccess orgId="org1" />);

    await selectOption("All workspaces", "Selected workspaces");
    expect(
      screen.getByText(/Support has Inbound Triggers but isn't allowed/),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveAttribute(
      "data-variant",
      "warning",
    );

    fireEvent.click(screen.getByRole("switch", { name: "Allow Support" }));
    expect(
      screen.queryByText(/has Inbound Triggers but isn't allowed/),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/inbound-triggers/access",
      expect.objectContaining({ method: "PUT" }),
    );
    expect(sentBody(fetchMock)).toEqual({
      gate: "selected",
      allowedWorkspaceIds: ["ws-1"],
    });
  });

  it("shows a field-mapped refusal on the gate field, without a toast", async () => {
    stubRejectedSave([{ path: ["gate"], message: "Gate is not allowed" }], 400);
    mockScopedSWR({ "/inbound-triggers/access": access() }, { strict: true });
    await renderList(<OrgInboundTriggerAccess orgId="org1" />);

    await selectOption("All workspaces", "Selected workspaces");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Gate is not allowed")).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("leaves the switches alone when saving another setting", async () => {
    const fetchMock = stubAcceptedSave(access().data);
    mockScopedSWR({ "/inbound-triggers/access": access() }, { strict: true });
    await renderList(<OrgInboundTriggerAccess orgId="org1" />);

    await selectOption("All workspaces", "No workspaces");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentBody(fetchMock)).toEqual({
      gate: "off",
      allowedWorkspaceIds: null,
    });
  });
});

describe("OrgA2aAccess", () => {
  const a2aAccess = {
    gate: "off",
    workspaces: [
      {
        id: "ws-1",
        name: "Support",
        ownerName: "Dana Owner",
        allowed: false,
        count: 1,
      },
    ],
  };

  it("is off, then saves the A2A gate, warning about endpoints it would cut off", async () => {
    const fetchMock = stubAcceptedSave(a2aAccess);
    mockScopedSWR({ "/a2a/access": { data: a2aAccess } }, { strict: true });
    await renderList(<OrgA2aAccess orgId="org1" />);

    expect(screen.getByRole("combobox")).toHaveTextContent("No workspaces");

    await selectOption("No workspaces", "Selected workspaces");
    expect(
      screen.getByText(/Support has A2A endpoints but isn't allowed/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("switch", { name: "Allow Support" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/a2a/access",
      expect.objectContaining({ method: "PUT" }),
    );
    expect(sentBody(fetchMock)).toEqual({
      gate: "selected",
      allowedWorkspaceIds: ["ws-1"],
    });
  });
});

describe("an Organization access gate's unsaved changes", () => {
  function selectedAccess(over: Record<string, unknown> = {}) {
    return {
      gate: "selected",
      workspaces: [
        {
          id: "ws-1",
          name: "Support",
          ownerName: "Dana Owner",
          allowed: true,
          count: 0,
          ...over,
        },
      ],
    };
  }

  it("holds a link click while a switch differs from the saved access", async () => {
    mockScopedSWR(
      { "/a2a/access": { data: selectedAccess() } },
      { strict: true },
    );
    await renderGuarded(<OrgA2aAccess orgId="org1" />);

    fireEvent.click(screen.getByRole("switch", { name: "Allow Support" }));
    fireEvent.click(screen.getByText("Elsewhere"));

    expect(elsewhereClicked).not.toHaveBeenCalled();
    expect(screen.getByText("Discard unsaved changes?")).toBeInTheDocument();
  });

  it("navigates freely once a switch is toggled back to the saved access", async () => {
    mockScopedSWR(
      { "/a2a/access": { data: selectedAccess() } },
      { strict: true },
    );
    await renderGuarded(<OrgA2aAccess orgId="org1" />);

    const allow = screen.getByRole("switch", { name: "Allow Support" });
    fireEvent.click(allow);
    fireEvent.click(allow);
    fireEvent.click(screen.getByText("Elsewhere"));

    expect(elsewhereClicked).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText("Discard unsaved changes?"),
    ).not.toBeInTheDocument();
  });

  it("navigates freely after a successful save", async () => {
    stubAcceptedSave(selectedAccess());
    mockScopedSWR(
      { "/a2a/access": { data: selectedAccess() } },
      { strict: true },
    );
    await renderGuarded(<OrgA2aAccess orgId="org1" />);

    fireEvent.click(screen.getByRole("switch", { name: "Allow Support" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled(),
    );
    // why: flush effects — the guard deregisters a render after the button disables
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByText("Elsewhere"));

    expect(
      screen.queryByText("Discard unsaved changes?"),
    ).not.toBeInTheDocument();
    expect(elsewhereClicked).toHaveBeenCalledTimes(1);
  });
});
