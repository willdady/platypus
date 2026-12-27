import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  authMock,
  authState,
  resetFormHarness,
  setDataFor,
  setLoading,
  stubAcceptedSave,
  stubPendingSave,
  swrMock,
} from "@/test/form-test-harness";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import {
  MEMORY_OFF_NOTICE_MESSAGE,
  MemoryOffNotice,
} from "./memory-off-notice";

const WORKSPACE_KEY = "/workspaces/ws1";

function workspace(over: Record<string, unknown> = {}) {
  return {
    id: "ws1",
    organizationId: "org1",
    ownerId: "u1",
    name: "Research",
    memoryExtractionProviderId: null,
    memoryNoteDismissed: false,
    ...over,
  };
}

function renderNotice() {
  return render(<MemoryOffNotice orgId="org1" workspaceId="ws1" />);
}

beforeEach(() => {
  resetFormHarness();
  authState.actor = "workspace-owner";
  authState.ownsWorkspace = true;
  authState.workspaceDelegation = null;
});

describe("MemoryOffNotice", () => {
  it("shows the note, a Turn on link to Workspace settings and Dismiss", () => {
    setDataFor(WORKSPACE_KEY, workspace());
    renderNotice();

    expect(screen.getByText(MEMORY_OFF_NOTICE_MESSAGE)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Turn on" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/settings",
    );
    const dismiss = screen.getByRole("button", { name: "Dismiss" });
    expect(dismiss).toHaveClass(
      "text-inherit",
      "underline",
      "underline-offset-2",
      "hover:text-foreground",
    );
    expect(dismiss).not.toHaveClass("text-primary");
  });

  it("shows to an Org Admin who does not own the Workspace", () => {
    authState.actor = "org-admin";
    authState.ownsWorkspace = false;
    setDataFor(WORKSPACE_KEY, workspace());
    renderNotice();

    expect(screen.getByText(MEMORY_OFF_NOTICE_MESSAGE)).toBeInTheDocument();
  });

  it("hides from a plain Org member", () => {
    authState.actor = "org-member";
    authState.ownsWorkspace = false;
    setDataFor(WORKSPACE_KEY, workspace());
    renderNotice();

    expect(
      screen.queryByText(MEMORY_OFF_NOTICE_MESSAGE),
    ).not.toBeInTheDocument();
  });

  it("hides when Memory is on", () => {
    setDataFor(
      WORKSPACE_KEY,
      workspace({ memoryExtractionProviderId: "provider-1" }),
    );
    renderNotice();

    expect(
      screen.queryByText(MEMORY_OFF_NOTICE_MESSAGE),
    ).not.toBeInTheDocument();
  });

  it("hides when the note has already been dismissed", () => {
    setDataFor(WORKSPACE_KEY, workspace({ memoryNoteDismissed: true }));
    renderNotice();

    expect(
      screen.queryByText(MEMORY_OFF_NOTICE_MESSAGE),
    ).not.toBeInTheDocument();
  });

  it("still shows in another Workspace whose note is not dismissed", () => {
    setDataFor(
      WORKSPACE_KEY,
      workspace({ id: "ws1", memoryNoteDismissed: true }),
    );
    setDataFor(
      "/workspaces/ws2",
      workspace({ id: "ws2", name: "Other", memoryNoteDismissed: false }),
    );
    const { rerender } = renderNotice();
    expect(
      screen.queryByText(MEMORY_OFF_NOTICE_MESSAGE),
    ).not.toBeInTheDocument();

    rerender(<MemoryOffNotice orgId="org1" workspaceId="ws2" />);

    expect(screen.getByText(MEMORY_OFF_NOTICE_MESSAGE)).toBeInTheDocument();
  });

  it("shows nothing until the Workspace has loaded", () => {
    setLoading(WORKSPACE_KEY);
    renderNotice();

    expect(
      screen.queryByText(MEMORY_OFF_NOTICE_MESSAGE),
    ).not.toBeInTheDocument();
  });

  it("labels Dismiss as Dismissing while the update is pending", async () => {
    setDataFor(WORKSPACE_KEY, workspace());
    const { resolve } = stubPendingSave(
      workspace({ memoryNoteDismissed: true }),
    );
    renderNotice();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));

    expect(
      await screen.findByRole("button", { name: "Dismissing..." }),
    ).toBeDisabled();

    resolve();
    await waitFor(() =>
      expect(
        screen.queryByText(MEMORY_OFF_NOTICE_MESSAGE),
      ).not.toBeInTheDocument(),
    );
  });

  it("dismisses through the Workspace update and hides at once", async () => {
    setDataFor(WORKSPACE_KEY, workspace());
    const fetchMock = stubAcceptedSave(
      workspace({ memoryNoteDismissed: true }),
    );
    renderNotice();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://test/organizations/org1/workspaces/ws1",
    );
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "PUT" });
    expect(
      JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string),
    ).toEqual({ name: "Research", memoryNoteDismissed: true });
    await waitFor(() =>
      expect(
        screen.queryByText(MEMORY_OFF_NOTICE_MESSAGE),
      ).not.toBeInTheDocument(),
    );
  });
});
