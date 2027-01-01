import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, screen, fireEvent, waitFor } from "@testing-library/react";
import { attachmentCreateSchema } from "@platypus/schemas";
import {
  expectSentBodyToMatchSchema,
  stubPendingSave,
  stubSaveSequence,
} from "@/test/test-utils";
import {
  authMock,
  swrMock,
  mockScopedSWR,
  resetListHarness,
  renderList,
  stubAcceptedSave,
  stubRejectedSave,
  mutate,
  type ListRead,
} from "@/test/list-test-harness";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { ManageAttachmentsDialog, SharedWithBadge } from "./manage-sharing";

// why: match by URL fragment in order — the attachments URL contains /workspaces
function renderDialog({
  attached = [],
  workspaces = [],
}: {
  attached?: ListRead;
  workspaces?: ListRead;
}) {
  mockScopedSWR({ "/attachments?": attached, "/workspaces": workspaces });
  return renderList(
    <ManageAttachmentsDialog
      orgId="org1"
      resourceType="agent"
      resource={{ id: "a1", name: "Support Bot" }}
      onClose={() => {}}
    />,
  );
}

beforeEach(resetListHarness);

describe("ManageAttachmentsDialog attach", () => {
  it("names its workspace search field for assistive technology", async () => {
    await renderDialog({ workspaces: [{ id: "ws1", name: "Engineering" }] });

    expect(
      screen.getByRole("combobox", { name: "Search workspaces" }),
    ).toBeInTheDocument();
  });

  it("POSTs the attachment and revalidates on success", async () => {
    const fetchMock = stubSaveSequence(
      { status: 200, body: { results: [] } },
      { status: 201, body: { id: "att-1" } },
    );

    await renderDialog({ workspaces: [{ id: "ws1", name: "Engineering" }] });
    fireEvent.click(screen.getByText("Engineering"));

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/attachments",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          resourceType: "agent",
          resourceId: "a1",
        }),
      }),
    );
    expect(
      expectSentBodyToMatchSchema(fetchMock, attachmentCreateSchema),
    ).toEqual({ resourceType: "agent", resourceId: "a1" });
  });

  it("lists what an Agent needs and attaches it all with one confirm", async () => {
    const fetchMock = stubSaveSequence(
      {
        status: 200,
        body: {
          results: [
            { resourceType: "provider", resourceId: "p1", name: "Primary" },
          ],
        },
      },
      { status: 201, body: { id: "att-1" } },
    );

    await renderDialog({ workspaces: [{ id: "ws1", name: "Engineering" }] });
    fireEvent.click(screen.getByText("Engineering"));

    expect(await screen.findByText("Primary")).toBeInTheDocument();
    expect(
      screen.getByText(/also attaches these resources/),
    ).toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Attach all" }));

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "http://test/organizations/org1/workspaces/ws1/attachments",
    );
    expect(
      expectSentBodyToMatchSchema(fetchMock, attachmentCreateSchema),
    ).toEqual({
      resourceType: "agent",
      resourceId: "a1",
      includeNeeds: true,
    });
  });

  it("moves focus into the review and back to the workspace search on cancel", async () => {
    stubSaveSequence({
      status: 200,
      body: {
        results: [
          { resourceType: "provider", resourceId: "p1", name: "Primary" },
        ],
      },
    });
    await renderDialog({ workspaces: [{ id: "ws1", name: "Engineering" }] });
    fireEvent.click(screen.getByText("Engineering"));

    const attachAll = await screen.findByRole("button", {
      name: "Attach all",
    });
    expect(attachAll).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Search workspaces" }),
      ).toHaveFocus(),
    );
  });

  it("surfaces the backend's reason inline and does not revalidate when attach is refused", async () => {
    stubSaveSequence(
      { status: 200, body: { results: [] } },
      { status: 409, body: { error: "Already attached" } },
    );

    await renderDialog({ workspaces: [{ id: "ws1", name: "Engineering" }] });
    fireEvent.click(screen.getByText("Engineering"));

    expect(await screen.findByText("Already attached")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveAttribute(
      "data-variant",
      "destructive",
    );
    expect(mutate).not.toHaveBeenCalled();
  });
});

describe("ManageAttachmentsDialog missing needs", () => {
  it("keeps intact Workspaces as wrapping chips after the ones with gaps", async () => {
    await renderDialog({
      attached: [
        {
          workspaceId: "ws1",
          workspaceName: "Engineering",
        },
        {
          workspaceId: "ws2",
          workspaceName: "Ops",
          missing: [
            {
              resourceType: "provider",
              resourceId: "p1",
              name: "Primary",
            },
          ],
        },
      ],
      workspaces: [{ id: "ws2", name: "Ops" }],
    });

    const missing = screen.getByText("Missing: Provider “Primary”");
    const intact = screen.getByText("Engineering");
    expect(
      missing.compareDocumentPosition(intact) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(intact).not.toHaveAttribute("title");
    expect(
      screen.getAllByRole("button", { name: "Attach missing" }),
    ).toHaveLength(1);
  });

  it("marks an attached Workspace with what is missing and repairs it with Attach missing", async () => {
    const fetchMock = stubAcceptedSave({}, 201);
    await renderDialog({
      attached: [
        {
          workspaceId: "ws1",
          workspaceName: "Engineering",
          missing: [
            {
              resourceType: "provider",
              resourceId: "p1",
              name: "Primary",
            },
          ],
        },
      ],
      workspaces: [{ id: "ws1", name: "Engineering" }],
    });

    expect(screen.getByText("Missing: Provider “Primary”")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Attach missing" }));

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/attachments",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          resourceType: "agent",
          resourceId: "a1",
          includeNeeds: true,
        }),
      }),
    );
    expect(
      expectSentBodyToMatchSchema(fetchMock, attachmentCreateSchema),
    ).toEqual({
      resourceType: "agent",
      resourceId: "a1",
      includeNeeds: true,
    });
  });
});

describe("ManageAttachmentsDialog detach", () => {
  it("marks the detaching Workspace busy until it finishes", async () => {
    const { resolve } = stubPendingSave();
    await renderDialog({
      attached: [{ workspaceId: "ws1", workspaceName: "Engineering" }],
    });

    const detach = screen.getByLabelText("Detach Engineering");
    act(() => detach.focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent(/^Detach$/);
    fireEvent.click(detach);

    await waitFor(() => expect(detach).toHaveAttribute("aria-busy", "true"));
    expect(detach).toBeDisabled();

    resolve();
    await waitFor(() => expect(detach).toBeEnabled());
  });

  it("surfaces the backend's reason inline and does not revalidate when detach is refused", async () => {
    stubRejectedSave(
      "This Agent is replying in this Workspace. Stop it or wait until it finishes, then detach it",
      409,
    );

    await renderDialog({
      attached: [{ workspaceId: "ws1", workspaceName: "Engineering" }],
    });
    fireEvent.click(screen.getByLabelText("Detach Engineering"));

    expect(
      await screen.findByText(
        "This Agent is replying in this Workspace. Stop it or wait until it finishes, then detach it",
      ),
    ).toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByText("Engineering")).toBeInTheDocument();
  });

  it("refreshes that Workspace's Agents and Session keys after detaching", async () => {
    stubAcceptedSave();

    await renderDialog({
      attached: [{ workspaceId: "ws1", workspaceName: "Engineering" }],
    });
    fireEvent.click(screen.getByLabelText("Detach Engineering"));

    await waitFor(() =>
      expect(mutate.mock.calls.some(([key]) => typeof key === "function")).toBe(
        true,
      ),
    );
    const predicate = mutate.mock.calls.find(
      ([key]) => typeof key === "function",
    )![0] as (key: unknown) => boolean;
    expect(
      predicate("http://test/organizations/org1/workspaces/ws1/sessions/s1"),
    ).toBe(true);
    expect(
      predicate("http://test/organizations/org1/workspaces/ws1/agents/a1"),
    ).toBe(true);
  });
});

describe("ManageAttachmentsDialog lifecycle", () => {
  it("does not carry a failure from the previous resource into the next", async () => {
    stubRejectedSave("Already attached", 409);
    mockScopedSWR({
      "/attachments?": [],
      "/workspaces": [{ id: "ws1", name: "Engineering" }],
    });

    const dialog = (resource: { id: string; name: string } | null) => (
      <ManageAttachmentsDialog
        orgId="org1"
        resourceType="agent"
        resource={resource}
        onClose={() => {}}
      />
    );

    const { rerender } = await renderList(
      dialog({ id: "a1", name: "Support Bot" }),
    );
    fireEvent.click(screen.getByText("Engineering"));
    expect(await screen.findByText("Already attached")).toBeInTheDocument();

    rerender(dialog(null));
    rerender(dialog({ id: "a2", name: "Other Bot" }));

    expect(screen.queryByText("Already attached")).not.toBeInTheDocument();
    expect(screen.getByText("Share “Other Bot”")).toBeInTheDocument();
  });
});

describe("loading states", () => {
  it("shows a placeholder, not a false empty, while the dialog's reads load", async () => {
    mockScopedSWR({
      "/attachments?": { isLoading: true },
      "/workspaces": { isLoading: true },
    });
    await renderList(
      <ManageAttachmentsDialog
        orgId="org1"
        resourceType="agent"
        resource={{ id: "a1", name: "Support Bot" }}
        onClose={() => {}}
      />,
    );

    expect(
      screen.getByRole("status", { name: "Loading attachments" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("status", { name: "Loading workspaces" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Not shared with any workspace yet."),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("No workspaces found.")).not.toBeInTheDocument();
  });

  it("shows the attachments read failure with a retry instead of claiming none", async () => {
    mockScopedSWR({
      "/attachments?": { error: new Error("500") },
      "/workspaces": [],
    });
    await renderList(
      <ManageAttachmentsDialog
        orgId="org1"
        resourceType="agent"
        resource={{ id: "a1", name: "Support Bot" }}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText(/Failed to load attachments/)).toBeInTheDocument();
    expect(
      screen.queryByText("Not shared with any workspace yet."),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mutate).toHaveBeenCalled();
  });

  it("shows the workspaces read failure with a retry instead of claiming none", async () => {
    mockScopedSWR({
      "/attachments?": [],
      "/workspaces": { error: new Error("500") },
    });
    await renderList(
      <ManageAttachmentsDialog
        orgId="org1"
        resourceType="agent"
        resource={{ id: "a1", name: "Support Bot" }}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText(/Failed to load workspaces/)).toBeInTheDocument();
    expect(screen.queryByText("No workspaces found.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mutate).toHaveBeenCalled();
  });

  it('shows the badge\'s read failure instead of "0 workspaces"', async () => {
    mockScopedSWR({ "/attachments?": { error: new Error("500") } });
    await renderList(
      <SharedWithBadge orgId="org1" resourceType="agent" resourceId="a1" />,
    );

    expect(screen.getByText("Workspaces unavailable")).toBeInTheDocument();
    expect(screen.queryByText("0 workspaces")).not.toBeInTheDocument();
  });

  it('shows the badge\'s placeholder, not "0 workspaces", while its read loads', async () => {
    mockScopedSWR({ "/attachments?": { isLoading: true } });
    await renderList(
      <SharedWithBadge orgId="org1" resourceType="agent" resourceId="a1" />,
    );

    expect(
      screen.getByLabelText("Loading shared workspaces"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/workspaces?$/)).not.toBeInTheDocument();
  });

  it("shows the badge's count once loaded", async () => {
    await renderList(
      <SharedWithBadge orgId="org1" resourceType="agent" resourceId="a1" />,
    );

    expect(screen.getByText("0 workspaces")).toBeInTheDocument();
  });

  it("labels the workspace search and exposes which workspaces are attached", async () => {
    mockScopedSWR({
      "/attachments?": [{ workspaceId: "ws1", workspaceName: "Engineering" }],
      "/workspaces": [{ id: "ws1", name: "Engineering" }],
    });
    await renderList(
      <ManageAttachmentsDialog
        orgId="org1"
        resourceType="agent"
        resource={{ id: "a1", name: "Support Bot" }}
        onClose={() => {}}
      />,
    );

    expect(screen.getByLabelText("Search workspaces")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Engineering" })).toBeChecked();
  });
});
