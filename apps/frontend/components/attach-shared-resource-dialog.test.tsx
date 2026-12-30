import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import {
  authMock,
  swrMock,
  mockScopedSWR,
  resetListHarness,
  renderList,
  mutate,
  stubRejectedSave,
} from "@/test/list-test-harness";
import { fireEvent, waitFor } from "@testing-library/react";
import {
  expectSentBodyToMatchSchema,
  stubPendingSave,
  stubSaveSequence,
} from "@/test/test-utils";
import { attachmentCreateSchema } from "@platypus/schemas";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { AttachSharedResourceDialog } from "./attach-shared-resource-dialog";

function renderDialog(
  attachedIds: string[] = [],
  resourceType: "skill" | "agent" = "skill",
) {
  return renderList(
    <AttachSharedResourceDialog
      open={true}
      onOpenChange={() => {}}
      orgId="org1"
      workspaceId="ws1"
      resourceType={resourceType}
      attachedIds={attachedIds}
      onAttached={() => {}}
    />,
  );
}

beforeEach(resetListHarness);

describe("AttachSharedResourceDialog", () => {
  it("shows a placeholder, not a false empty, while the list loads", async () => {
    mockScopedSWR({ "/skills": { isLoading: true } }, { strict: true });
    await renderDialog();

    expect(
      screen.getByRole("status", { name: "Loading shared skills" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No shared skills available to attach."),
    ).not.toBeInTheDocument();
  });

  it("shows the read failure with a retry instead of claiming none are available", async () => {
    mockScopedSWR({ "/skills": { error: new Error("500") } }, { strict: true });
    await renderDialog();

    expect(
      screen.getByText(/Failed to load shared skills/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No shared skills available to attach."),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mutate).toHaveBeenCalled();
  });

  it("clears a refused attach error when the dialog closes and reopens", async () => {
    stubRejectedSave("Already attached", 409);
    mockScopedSWR(
      { "/skills": [{ id: "s1", name: "Research" }] },
      { strict: true },
    );
    const dialog = (open: boolean) => (
      <AttachSharedResourceDialog
        open={open}
        onOpenChange={() => {}}
        orgId="org1"
        workspaceId="ws1"
        resourceType="skill"
        attachedIds={[]}
        onAttached={() => {}}
      />
    );
    const { rerender } = await renderList(dialog(true));

    fireEvent.click(screen.getByRole("button", { name: "Attach" }));
    expect(await screen.findByText("Already attached")).toBeInTheDocument();

    rerender(dialog(false));
    rerender(dialog(true));

    expect(screen.queryByText("Already attached")).not.toBeInTheDocument();
  });

  it("says none are available once loaded with nothing unattached", async () => {
    mockScopedSWR(
      { "/skills": [{ id: "s1", name: "Research" }] },
      { strict: true },
    );
    await renderDialog(["s1"]);

    expect(
      screen.getByText("No shared skills available to attach."),
    ).toBeInTheDocument();
  });

  it("lists the unattached resources once loaded", async () => {
    mockScopedSWR(
      { "/skills": [{ id: "s1", name: "Research" }] },
      { strict: true },
    );
    await renderDialog();

    expect(screen.getByText("Research")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Attach" })).toBeInTheDocument();
  });

  it("shows Attaching... on the row in flight", async () => {
    const { resolve } = stubPendingSave({ id: "att-1" }, 201);
    mockScopedSWR(
      { "/skills": [{ id: "s1", name: "Research" }] },
      { strict: true },
    );
    await renderDialog();

    fireEvent.click(screen.getByRole("button", { name: "Attach" }));

    expect(
      await screen.findByRole("button", { name: "Attaching..." }),
    ).toBeDisabled();

    resolve();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Attach" })).toBeEnabled(),
    );
  });

  it("lists what an Agent needs and attaches it all with one confirm", async () => {
    const fetchMock = stubSaveSequence(
      {
        status: 200,
        body: {
          results: [
            { resourceType: "provider", resourceId: "p1", name: "Primary" },
            { resourceType: "skill", resourceId: "s1", name: "Research" },
          ],
        },
      },
      { status: 201, body: { id: "att-1" } },
    );
    mockScopedSWR(
      { "/agents": [{ id: "a1", name: "Shared Agent" }] },
      { strict: true },
    );
    const onAttached = vi.fn();
    await renderList(
      <AttachSharedResourceDialog
        open={true}
        onOpenChange={() => {}}
        orgId="org1"
        workspaceId="ws1"
        resourceType="agent"
        attachedIds={[]}
        onAttached={onAttached}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Attach" }));

    expect(await screen.findByText("Also attaches")).toBeInTheDocument();
    expect(screen.getByText("Primary")).toBeInTheDocument();
    expect(screen.getByText("Research")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://test/organizations/org1/workspaces/ws1/attachments/missing?resourceType=agent&resourceId=a1",
    );
    expect(onAttached).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Attach all" }));

    await waitFor(() => expect(onAttached).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledTimes(2);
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

  it("moves focus into the review and back to Attach on cancel", async () => {
    stubSaveSequence({
      status: 200,
      body: {
        results: [
          { resourceType: "provider", resourceId: "p1", name: "Primary" },
        ],
      },
    });
    mockScopedSWR(
      { "/agents": [{ id: "a1", name: "Shared Agent" }] },
      { strict: true },
    );
    await renderDialog([], "agent");

    fireEvent.click(screen.getByRole("button", { name: "Attach" }));

    const attachAll = await screen.findByRole("button", {
      name: "Attach all",
    });
    expect(attachAll).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Attach" })).toHaveFocus(),
    );
  });

  it("attaches an Agent directly when it needs nothing extra", async () => {
    const fetchMock = stubSaveSequence(
      { status: 200, body: { results: [] } },
      { status: 201, body: { id: "att-1" } },
    );
    mockScopedSWR(
      { "/agents": [{ id: "a1", name: "Shared Agent" }] },
      { strict: true },
    );
    const onAttached = vi.fn();
    await renderList(
      <AttachSharedResourceDialog
        open={true}
        onOpenChange={() => {}}
        orgId="org1"
        workspaceId="ws1"
        resourceType="agent"
        attachedIds={[]}
        onAttached={onAttached}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Attach" }));

    await waitFor(() => expect(onAttached).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "http://test/organizations/org1/workspaces/ws1/attachments",
    );
    expect(
      expectSentBodyToMatchSchema(fetchMock, attachmentCreateSchema),
    ).toEqual({ resourceType: "agent", resourceId: "a1" });
  });

  it("refreshes the Workspace's Agents and Session keys after reattaching an Agent", async () => {
    stubSaveSequence(
      { status: 200, body: { results: [] } },
      { status: 201, body: { id: "att-1" } },
    );
    mockScopedSWR(
      { "/agents": [{ id: "a1", name: "Shared Agent" }] },
      { strict: true },
    );
    await renderDialog([], "agent");

    fireEvent.click(screen.getByRole("button", { name: "Attach" }));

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
