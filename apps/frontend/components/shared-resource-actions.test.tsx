import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "http://test",
  useAuth: () => ({ user: { id: "u1" }, actor: "org-admin" }),
}));

let orgRows: { id: string; name: string }[] = [];

vi.mock("swr", () => ({
  useSWRConfig: () => ({ cache: new Map() }),
  __esModule: true,
  default: () => ({ data: { results: orgRows }, isLoading: false }),
}));

import {
  AttachSharedAction,
  DetachSharedDialog,
  PromoteSharedDialog,
} from "./shared-resource-actions";
import type { PromoteFlow } from "@/hooks/use-shared-resource-actions";
import type { DeleteFlow } from "@/hooks/use-delete-flow";
import { attachmentCreateSchema } from "@platypus/schemas";
import { expectSentBodyToMatchSchema, jsonResponse } from "@/test/test-utils";

afterEach(() => {
  orgRows = [];
});

describe.each([
  { resourceType: "skill" as const, label: "Attach shared skill" },
  { resourceType: "provider" as const, label: "Attach shared provider" },
])("AttachSharedAction ($resourceType)", ({ resourceType, label }) => {
  it("offers only the organization rows this workspace has not attached", () => {
    orgRows = [
      { id: "r1", name: "Already Here" },
      { id: "r2", name: "Available" },
    ];

    render(
      <AttachSharedAction
        orgId="org1"
        workspaceId="ws1"
        resourceType={resourceType}
        label={label}
        resources={[{ id: "r1", scope: "organization" }]}
        onAttached={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: label }));

    expect(screen.getByText("Available")).toBeInTheDocument();
    expect(screen.queryByText("Already Here")).not.toBeInTheDocument();
  });

  it("attaches the chosen row and tells the list to revalidate", async () => {
    orgRows = [{ id: "r2", name: "Available" }];
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(201, {}));
    vi.stubGlobal("fetch", fetchMock);
    const onAttached = vi.fn();

    render(
      <AttachSharedAction
        orgId="org1"
        workspaceId="ws1"
        resourceType={resourceType}
        label={label}
        resources={[]}
        onAttached={onAttached}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: label }));
    fireEvent.click(screen.getByRole("button", { name: "Attach" }));

    await waitFor(() => expect(onAttached).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test/organizations/org1/workspaces/ws1/attachments",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ resourceType, resourceId: "r2" }),
      }),
    );
    expect(
      expectSentBodyToMatchSchema(fetchMock, attachmentCreateSchema),
    ).toEqual({ resourceType, resourceId: "r2" });
  });

  it("surfaces the backend's reason when the attach is refused", async () => {
    orgRows = [{ id: "r2", name: "Available" }];
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(jsonResponse(409, { error: "Already attached" })),
    );
    const onAttached = vi.fn();

    render(
      <AttachSharedAction
        orgId="org1"
        workspaceId="ws1"
        resourceType={resourceType}
        label={label}
        resources={[]}
        onAttached={onAttached}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: label }));
    fireEvent.click(screen.getByRole("button", { name: "Attach" }));

    expect(await screen.findByText("Already attached")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveAttribute(
      "data-variant",
      "destructive",
    );
    expect(onAttached).not.toHaveBeenCalled();
  });
});

describe("PromoteSharedDialog blockers", () => {
  it("renders the blockers in the shared warning Alert", () => {
    const promote: PromoteFlow<{ id: string; name: string }> = {
      selected: { id: "r1", name: "Shared Skill" },
      error: null,
      blockers: [
        { type: "skill", id: "s1", name: "Private Skill" },
        { type: "provider", id: "p1", name: "Private Provider" },
      ],
      promoting: false,
      open: vi.fn(),
      close: vi.fn(),
      confirm: vi.fn(),
    };

    render(<PromoteSharedDialog promote={promote} noun="skill" />);

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveAttribute(
      "data-variant",
      "warning",
    );
    expect(screen.getByText("Private Skill")).toBeInTheDocument();
    expect(screen.getByText("Private Provider")).toBeInTheDocument();
  });

  it("shows Promoting... and ignores dismissal while promoting", () => {
    const promote: PromoteFlow<{ id: string; name: string }> = {
      selected: { id: "r1", name: "Shared Skill" },
      error: null,
      blockers: [],
      promoting: true,
      open: vi.fn(),
      close: vi.fn(),
      confirm: vi.fn(),
    };

    render(<PromoteSharedDialog promote={promote} noun="skill" />);

    expect(screen.getByRole("button", { name: "Promoting..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(promote.close).not.toHaveBeenCalled();
  });
});

describe("DetachSharedDialog", () => {
  function detachFlow(
    overrides: Partial<DeleteFlow<{ id: string; name: string }>> = {},
  ): DeleteFlow<{ id: string; name: string }> {
    return {
      target: { id: "a1", name: "Scout" },
      open: true,
      error: null,
      deleting: false,
      request: vi.fn(),
      close: vi.fn(),
      confirm: vi.fn(),
      dialogProps: {
        open: true,
        onOpenChange: vi.fn(),
        onConfirm: vi.fn(),
        loading: false,
        error: null,
      },
      ...overrides,
    };
  }

  it("shows Detaching... and ignores dismissal while detaching", () => {
    const detach = detachFlow({ deleting: true });

    render(
      <DetachSharedDialog
        detach={detach}
        noun="agent"
        canDetach
        orgSettingsHref={(target) => `/org/settings/agents/${target.id}`}
      />,
    );

    expect(screen.getByRole("button", { name: "Detaching..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(detach.close).not.toHaveBeenCalled();
  });
});
