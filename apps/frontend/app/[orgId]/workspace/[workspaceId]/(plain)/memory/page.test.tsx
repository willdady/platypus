import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  USER_FACT_MAX_PER_WORKSPACE,
  userFactCreateSchema,
  userFactUpdateSchema,
} from "@platypus/schemas";
import {
  authMock,
  authState,
  mockScopedSWR,
  mutate,
  resetListHarness,
  setupUser,
  stubAcceptedSave,
  stubRejectedSave,
  swrMock,
  toastError,
  toastSuccess,
} from "@/test/list-test-harness";
import {
  expectSentBodyToMatchSchema,
  revalidatedKeys,
} from "@/test/test-utils";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("swr", () => swrMock);

import { MemoryPage } from "./memory-page";

const workspace = {
  id: "ws1",
  organizationId: "org1",
  ownerId: "u1",
  name: "Support",
  memoryExtractionProviderId: "p1",
};

function factRow(over: Record<string, unknown> = {}) {
  return {
    id: "f1",
    workspaceId: "ws1",
    text: "Prefers concise answers",
    author: "user",
    agentSessionId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: new Date(Date.now() - 60_000).toISOString(),
    ...over,
  };
}

function renderMemory() {
  return render(<MemoryPage orgId="org1" workspaceId="ws1" />);
}

function mockMemoryReads(
  factsRead: unknown,
  workspaceData: unknown = workspace,
) {
  mockScopedSWR(
    {
      "/user-facts": factsRead as never,
      "/workspaces/ws1": { data: workspaceData },
    },
    { strict: true },
  );
}

beforeEach(() => {
  resetListHarness();
  authState.ownsWorkspace = true;
});

describe("MemoryPage", () => {
  it("shows each fact as plain text with its author, update time, session link and the count", () => {
    mockMemoryReads([
      factRow(),
      factRow({
        id: "f2",
        text: "**Works** on invoices",
        author: "agent",
        agentSessionId: "session-1",
      }),
      factRow({ id: "f3", text: "Nightly digest", author: "job" }),
    ]);
    renderMemory();

    expect(screen.getByText("Prefers concise answers")).toBeInTheDocument();
    expect(screen.getByText("**Works** on invoices")).toBeInTheDocument();
    expect(screen.getByText("Written by you")).toBeInTheDocument();
    expect(
      screen.getByText("You asked an agent to remember this"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Learned automatically from a session"),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Updated/)).toHaveLength(3);
    expect(screen.getByText("3 of 100")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View session" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/sessions/session-1",
    );
  });

  it("shows Workspace Owner instead of You to someone who does not own the Workspace", () => {
    authState.ownsWorkspace = false;
    mockMemoryReads([factRow()]);
    renderMemory();

    expect(
      screen.getByText("Written by the Workspace Owner"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Written by you")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add fact" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Actions for/ }),
    ).not.toBeInTheDocument();
  });

  it("offers no Add on an empty page to someone who does not own the Workspace", () => {
    authState.ownsWorkspace = false;
    mockMemoryReads([]);
    renderMemory();

    expect(screen.getByText("No facts yet")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Facts are learned from the Workspace Owner's Sessions. Only the Workspace Owner can add one.",
      ),
    ).toBeInTheDocument();
  });

  it("says Memory is off and links to Workspace settings, while still showing stored facts", () => {
    mockMemoryReads([factRow()], {
      ...workspace,
      memoryExtractionProviderId: null,
    });
    renderMemory();

    expect(screen.getByText("Memory is off")).toBeInTheDocument();
    expect(screen.getByText("Prefers concise answers")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Workspace settings" }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/settings");
  });

  it("does not say Memory is off when a provider is set", () => {
    mockMemoryReads([factRow()]);
    renderMemory();

    expect(screen.queryByText("Memory is off")).not.toBeInTheDocument();
  });

  it("disables Add and says why at the limit", () => {
    mockMemoryReads(
      Array.from({ length: USER_FACT_MAX_PER_WORKSPACE }, (_, i) =>
        factRow({ id: `f${i}`, text: `Fact ${i}` }),
      ),
    );
    renderMemory();

    expect(screen.getByText("100 of 100")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add fact" })).toBeDisabled();
    expect(
      screen.getByText(/Delete a fact before adding another/),
    ).toBeInTheDocument();
  });

  it("adds a fact from the empty page", async () => {
    mockMemoryReads([]);
    const fetchMock = stubAcceptedSave(factRow({ text: "New fact" }), 201);
    renderMemory();
    expect(
      screen.getByText(
        "Facts are learned from your Sessions, or you can add one yourself.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add fact" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Fact"), {
      target: { value: "  New fact  " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Fact added"),
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "http://test/organizations/org1/workspaces/ws1/user-facts",
    );
    expect(init.method).toBe("POST");
    expect(
      expectSentBodyToMatchSchema(fetchMock, userFactCreateSchema),
    ).toEqual({ text: "  New fact  " });
  });

  it("edits a fact with PATCH", async () => {
    mockMemoryReads([factRow({ author: "agent" })]);
    const fetchMock = stubAcceptedSave(factRow({ text: "Edited" }));
    renderMemory();

    await setupUser().click(
      screen.getByRole("button", { name: /Actions for/ }),
    );
    await setupUser().click(screen.getByRole("menuitem", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Fact"), {
      target: { value: "Edited" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Fact updated"),
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "http://test/organizations/org1/workspaces/ws1/user-facts/f1",
    );
    expect(init.method).toBe("PATCH");
    expect(
      expectSentBodyToMatchSchema(fetchMock, userFactUpdateSchema),
    ).toEqual({ text: "Edited" });
  });

  it("toasts a refused duplicate edit like any other failed save and keeps the dialog open", async () => {
    mockMemoryReads([
      factRow({ id: "f1", text: "Prefers concise answers" }),
      factRow({ id: "f2", text: "Likes tea" }),
    ]);
    stubRejectedSave("You already have this fact.", 409);
    renderMemory();

    await setupUser().click(
      screen.getByRole("button", {
        name: "Actions for Prefers concise answers",
      }),
    );
    await setupUser().click(screen.getByRole("menuitem", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Fact"), {
      target: { value: "Likes tea" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("You already have this fact."),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Fact")).toHaveValue("Likes tea");
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("asks for confirmation before deleting a fact", async () => {
    mockMemoryReads([factRow()]);
    const fetchMock = stubAcceptedSave({ message: "User fact deleted" });
    renderMemory();

    await setupUser().click(
      screen.getByRole("button", { name: /Actions for/ }),
    );
    await setupUser().click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Delete fact")).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "a session you're already using keeps it until that session has been quiet for an hour.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(mutate).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "http://test/organizations/org1/workspaces/ws1/user-facts/f1",
    );
    expect(init.method).toBe("DELETE");
  });

  it("shows Delete all right before Add fact", () => {
    mockMemoryReads([factRow()]);
    renderMemory();

    const names = screen
      .getAllByRole("button")
      .map((button) => button.textContent?.trim());
    expect(names.slice(0, 2)).toEqual(["Delete all", "Add fact"]);
  });

  it("offers Delete all with no facts, since recaps can exist without them", () => {
    mockMemoryReads([]);
    renderMemory();

    expect(
      screen.getByRole("button", { name: "Delete all" }),
    ).toBeInTheDocument();
  });

  it("hides Delete all from someone who does not own the Workspace", () => {
    authState.ownsWorkspace = false;
    mockMemoryReads([factRow()]);
    renderMemory();

    expect(
      screen.queryByRole("button", { name: "Delete all" }),
    ).not.toBeInTheDocument();
  });

  it("deletes all memory after confirmation and refreshes facts and Sessions", async () => {
    mockMemoryReads([factRow()]);
    const fetchMock = stubAcceptedSave({ message: "Memory deleted" });
    renderMemory();

    await setupUser().click(screen.getByRole("button", { name: "Delete all" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Delete all memory?")).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "This deletes every User fact and session recap in this workspace. Your sessions stay, but agents won't remember anything said before now. Every existing session is affected: its prompt cache is reset, so its next reply may be slower and cost more. This can't be undone.",
      ),
    ).toBeInTheDocument();

    fireEvent.change(within(dialog).getByRole("textbox"), {
      target: { value: "Delete all memory" },
    });
    await setupUser().click(
      within(dialog).getByRole("button", { name: "Delete all" }),
    );

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Memory deleted"),
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://test/organizations/org1/workspaces/ws1/memory");
    expect(init.method).toBe("DELETE");
    expect(init.body).toBeUndefined();
    expect(mutate).toHaveBeenCalledWith();
    expect(
      revalidatedKeys(mutate, [
        "http://test/organizations/org1/workspaces/ws1/sessions/session-1",
        "http://test/organizations/org1/workspaces/ws1/sessions",
      ]),
    ).toEqual([
      "http://test/organizations/org1/workspaces/ws1/sessions/session-1",
      "http://test/organizations/org1/workspaces/ws1/sessions",
    ]);
    expect(
      revalidatedKeys(mutate, [
        "http://test/organizations/org2/workspaces/ws1/sessions/session-1",
        "http://test/organizations/org1/workspaces/ws1/user-facts",
      ]),
    ).toEqual([]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the Delete all dialog open with the failure inline", async () => {
    mockMemoryReads([factRow()]);
    stubRejectedSave("Only the workspace owner can perform this action", 403);
    renderMemory();

    await setupUser().click(screen.getByRole("button", { name: "Delete all" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), {
      target: { value: "Delete all memory" },
    });
    await setupUser().click(
      within(dialog).getByRole("button", { name: "Delete all" }),
    );

    await waitFor(() =>
      expect(
        within(dialog).getByText(
          "Only the workspace owner can perform this action",
        ),
      ).toBeInTheDocument(),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("shows the loading and error states", () => {
    mockMemoryReads({ isLoading: true });
    const { unmount } = renderMemory();
    expect(
      screen.getByRole("status", { name: "Loading facts" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("0 of 100")).not.toBeInTheDocument();
    unmount();

    mockMemoryReads({ error: { message: "network down" } });
    renderMemory();
    expect(
      screen.getByText(/Failed to load facts\. network down/),
    ).toBeInTheDocument();
    expect(screen.queryByText("0 of 100")).not.toBeInTheDocument();
  });
});
