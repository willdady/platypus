import { describe, it, expect, vi, afterEach } from "vitest";
import userEvent from "@testing-library/user-event";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import {
  kanbanCardCommentCreateSchema,
  kanbanCardCommentUpdateSchema,
  type KanbanCard,
  type KanbanCardComment,
  type KanbanLabel,
} from "@platypus/schemas";

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "http://test",
  useAuth: () => ({ user: { id: "u1", name: "Alice", image: null } }),
}));

const { toastErrorSpy } = vi.hoisted(() => ({ toastErrorSpy: vi.fn() }));
vi.mock("sonner", () => ({
  toast: { error: toastErrorSpy, success: vi.fn() },
}));

let comments: Serialized<KanbanCardComment>[] = [];
let assignableAgents: { id: string; name: string }[] = [];
let assignableAgentsError: Error | undefined;
const mutateCommentsSpy = vi.fn();

vi.mock("swr", () => ({
  useSWRConfig: () => ({ cache: new Map() }),
  __esModule: true,
  default: (key: string | null) => {
    if (typeof key === "string" && key.includes("/comments")) {
      return { data: { results: comments }, mutate: mutateCommentsSpy };
    }
    if (typeof key === "string" && key.includes("/agents")) {
      return {
        data: assignableAgentsError ? undefined : { results: assignableAgents },
        error: assignableAgentsError,
        mutate: vi.fn(),
      };
    }
    return { data: { results: [] }, mutate: vi.fn() };
  },
}));

import { KanbanCardDialog } from "./kanban-card-dialog";
import { UnsavedChangesProvider } from "./unsaved-changes-guard";
import {
  expectSentBodyToMatchSchema,
  jsonResponse,
  stubAcceptedSave,
  stubPendingSave,
} from "@/test/test-utils";
import type { Serialized, WriteOutcome } from "@/lib/api-write";
import { formatDate } from "@/lib/format-date";

type SaveHandler = Parameters<typeof KanbanCardDialog>[0]["onSave"];

const card: Serialized<KanbanCard> = {
  id: "c1",
  title: "Ship the release",
  body: "Details",
  labelIds: [],
  assignees: [],
  dueDate: null,
  priority: "none",
  createdAt: new Date("2026-01-01").toISOString(),
  updatedAt: new Date("2026-01-01").toISOString(),
} as unknown as Serialized<KanbanCard>;

const existingComment: Serialized<KanbanCardComment> = {
  id: "cm1",
  body: "First comment",
  createdByName: "Bob",
  createdAt: new Date("2026-01-01").toISOString(),
} as unknown as Serialized<KanbanCardComment>;

function setViewportWidth(width: number) {
  window.matchMedia = vi.fn((query: string) => {
    const maxWidth = /max-width:\s*(\d+)px/.exec(query);
    return {
      matches: maxWidth ? width <= Number(maxWidth[1]) : false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
  }) as unknown as typeof window.matchMedia;
}

function acceptedDelete(): Promise<WriteOutcome<unknown>> {
  return Promise.resolve({
    outcome: "success",
    data: null,
    revalidateKeys: [],
  });
}

function dialogElement({
  card: shownCard = card,
  labels = [],
  columns = [],
  columnId = null,
  open = true,
  onOpenChange = () => {},
  onSave = () => {},
  onDelete = acceptedDelete,
}: {
  card?: Serialized<KanbanCard> | null;
  labels?: KanbanLabel[];
  columns?: { id: string; name: string }[];
  columnId?: string | null;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onSave?: SaveHandler;
  onDelete?: (cardId: string) => Promise<WriteOutcome<unknown>>;
} = {}) {
  return (
    <UnsavedChangesProvider>
      <KanbanCardDialog
        card={shownCard}
        labels={labels}
        columns={columns}
        columnId={columnId}
        open={open}
        onOpenChange={onOpenChange}
        onSave={onSave}
        onDelete={onDelete}
        orgId="org1"
        workspaceId="ws1"
        boardId="b1"
      />
    </UnsavedChangesProvider>
  );
}

function renderDialog(
  onOpenChange: (open: boolean) => void = () => {},
  onDelete: (cardId: string) => Promise<WriteOutcome<unknown>> = acceptedDelete,
) {
  return render(dialogElement({ onOpenChange, onDelete }));
}

async function openCardDeleteConfirm() {
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  return screen.findByRole("dialog", { name: "Delete card" });
}

async function openCommentDeleteConfirm() {
  fireEvent.click(
    screen.getByRole("button", { name: /^Delete comment by Bob/ }),
  );
  return screen.findByRole("dialog", { name: "Delete comment" });
}

function openTab(name: "Details" | "Comments" | "History") {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
}

afterEach(() => {
  comments = [];
  assignableAgents = [];
  assignableAgentsError = undefined;
  mutateCommentsSpy.mockClear();
  toastErrorSpy.mockClear();
  setViewportWidth(1024);
});

describe("KanbanCardDialog add comment", () => {
  it("surfaces the backend's reason and does not revalidate when the comment is refused", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(400, { error: "Comment too long" }));
    vi.stubGlobal("fetch", fetchMock);

    renderDialog();

    fireEvent.change(screen.getByRole("textbox", { name: "Add a comment" }), {
      target: { value: "A new comment" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));

    await waitFor(() =>
      expect(toastErrorSpy).toHaveBeenCalledWith("Comment too long"),
    );
    expect(mutateCommentsSpy).not.toHaveBeenCalled();
  });
});

describe("KanbanCardDialog comment double submit", () => {
  it("sends one comment for a double click, disabled and labelled while pending", async () => {
    const { fetchMock, resolve } = stubPendingSave({ id: "cm2" });
    renderDialog();

    fireEvent.change(screen.getByRole("textbox", { name: "Add a comment" }), {
      target: { value: "A new comment" },
    });
    const submit = screen.getByRole("button", { name: "Comment" });
    fireEvent.click(submit);
    fireEvent.click(submit);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(submit).toBeDisabled();
    expect(submit).toHaveTextContent("Commenting...");
    resolve();
    await waitFor(() => expect(mutateCommentsSpy).toHaveBeenCalledOnce());
  });

  it("sends one comment delete for a double click", async () => {
    comments = [existingComment];
    const { fetchMock, resolve } = stubPendingSave();
    renderDialog();
    const cardDelete = screen.getByRole("button", { name: "Delete" });

    const confirmDialog = await openCommentDeleteConfirm();
    const confirm = within(confirmDialog).getByRole("button", {
      name: "Delete",
    });
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(confirm).toBeDisabled();
    expect(confirm).toHaveTextContent("Deleting...");
    expect(cardDelete).not.toHaveTextContent("Deleting...");
    resolve();
    await waitFor(() => expect(mutateCommentsSpy).toHaveBeenCalledOnce());
  });

  it("labels only the comment write in flight as pending", async () => {
    comments = [existingComment];
    const { resolve } = stubPendingSave({ id: "cm2" });
    renderDialog();

    fireEvent.change(screen.getByRole("textbox", { name: "Add a comment" }), {
      target: { value: "A new comment" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));

    expect(
      await screen.findByRole("button", { name: "Commenting..." }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /^Delete comment by Bob/ }),
    ).toHaveTextContent(/^Delete$/);
    resolve();
  });

  it("sends one comment edit for a double click", async () => {
    comments = [existingComment];
    const { fetchMock, resolve } = stubPendingSave({ id: "cm1" });
    renderDialog();

    fireEvent.click(screen.getByText("Edit"));
    const save = screen.getAllByRole("button", { name: "Save" })[0];
    fireEvent.click(save);
    fireEvent.click(save);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    resolve();
    await waitFor(() => expect(mutateCommentsSpy).toHaveBeenCalledOnce());
  });
});

describe("KanbanCardDialog edit comment", () => {
  it("surfaces the backend's reason and does not revalidate when the edit is refused", async () => {
    comments = [existingComment];
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(404, { error: "Comment not found" }));
    vi.stubGlobal("fetch", fetchMock);

    renderDialog();

    fireEvent.click(screen.getByText("Edit"));
    fireEvent.change(screen.getByDisplayValue("First comment"), {
      target: { value: "Edited comment" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);

    await waitFor(() =>
      expect(toastErrorSpy).toHaveBeenCalledWith("Comment not found"),
    );
    expect(mutateCommentsSpy).not.toHaveBeenCalled();
  });
});

describe("KanbanCardDialog accessibility", () => {
  it("names the dialog and its metadata controls", () => {
    render(
      dialogElement({
        columns: [
          { id: "col1", name: "To do" },
          { id: "col2", name: "Done" },
        ],
        columnId: "col1",
      }),
    );

    expect(
      screen.getByRole("dialog", { name: /Card details/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: /Ship the release/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Column" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Priority" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Assignee" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Assign..." }),
    ).toBeInTheDocument();
  });

  it("names the comment editor", () => {
    comments = [existingComment];
    renderDialog();

    fireEvent.click(screen.getByText("Edit"));

    expect(
      screen.getByRole("textbox", { name: /^Edit comment by Bob/ }),
    ).toBeInTheDocument();
  });
});

describe("KanbanCardDialog assignee picker", () => {
  it("names a resolved assignee when the agents read fails, and shows the error", () => {
    assignableAgentsError = new Error("500");
    render(
      dialogElement({
        card: {
          ...card,
          assignees: [{ type: "agent", id: "archived-agent" }],
          resolvedAssignees: [
            {
              type: "agent",
              id: "archived-agent",
              name: "Old Bot",
              image: null,
            },
          ],
        },
      }),
    );

    expect(screen.getByRole("button", { name: /Old Bot/ })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Failed to load agents/,
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("shows Unknown rather than Assign... for an assignee it cannot resolve", () => {
    render(
      dialogElement({
        card: {
          ...card,
          assignees: [{ type: "agent", id: "gone-agent" }],
          resolvedAssignees: [],
        },
      }),
    );

    expect(screen.getByRole("button", { name: /Unknown/ })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Assign/ }),
    ).not.toBeInTheDocument();
  });

  it("keeps a hidden Agent in the picker", async () => {
    assignableAgents = [{ id: "a1", name: "Hidden Helper" }];
    renderDialog();

    const button = screen.getByRole("button", { name: "Assign..." });
    fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(button, { button: 0, pointerId: 1 });
    fireEvent.click(button, { button: 0 });

    expect(
      await screen.findByRole("menuitem", { name: /Hidden Helper/ }),
    ).toBeInTheDocument();
  });
});

describe("KanbanCardDialog due date", () => {
  const cardWithDueDate: Serialized<KanbanCard> = {
    ...card,
    dueDate: "2026-01-15T00:00:00.000Z",
  };

  beforeEach(() => {
    vi.useFakeTimers({
      now: new Date("2026-01-10T00:00:00.000Z"),
      toFake: ["Date"],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const openDueDatePicker = () =>
    fireEvent.click(
      screen.getByRole("button", {
        // why: the label is in the viewer's locale, so CI and dev machines differ
        name: (name) => name.includes(formatDate("2026-01-15T00:00:00.000Z")),
      }),
    );

  it("sends a chosen day as an ISO datetime", () => {
    const onSave = vi.fn<SaveHandler>();
    render(dialogElement({ onSave, card: cardWithDueDate }));

    openDueDatePicker();
    fireEvent.click(screen.getByRole("button", { name: /January 16th, 2026/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).toHaveBeenCalledWith("c1", {
      title: "Ship the release",
      body: "Details",
      labelIds: [],
      assignees: [],
      dueDate: "2026-01-16T00:00:00.000Z",
      priority: "none",
    });
  });

  it("clears the due date when the selected day is clicked again", () => {
    const onSave = vi.fn<SaveHandler>();
    render(dialogElement({ onSave, card: cardWithDueDate }));

    openDueDatePicker();
    fireEvent.click(screen.getByRole("button", { name: /January 15th, 2026/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).toHaveBeenCalledWith(
      "c1",
      expect.objectContaining({ dueDate: null }),
    );
  });
});

describe("KanbanCardDialog editing", () => {
  it("labels the title and description fields visibly", () => {
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Edit card" }));

    const title = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Title",
    });
    expect(title).toHaveValue("Ship the release");
    expect(title.labels?.[0]).toHaveTextContent("Title");
    const description = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Description",
    });
    expect(description).toHaveValue("Details");
    expect(description.labels?.[0]).toHaveTextContent("Description");
  });
});

describe("KanbanCardDialog fields across card updates", () => {
  const newerCard: Serialized<KanbanCard> = {
    ...card,
    title: "Ship the release today",
    body: "The board's copy",
    updatedAt: new Date("2026-01-02").toISOString(),
  };

  it("keeps unsaved field edits when a newer version of the card arrives", () => {
    const { rerender } = render(dialogElement());
    fireEvent.click(screen.getByRole("button", { name: "Edit card" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "A title I am still typing" },
    });

    rerender(dialogElement({ card: newerCard }));

    expect(
      screen.getByRole<HTMLInputElement>("textbox", { name: "Title" }),
    ).toHaveValue("A title I am still typing");
  });

  it("shows the newer version when the dialog has no unsaved edits", () => {
    const { rerender } = render(dialogElement());

    rerender(dialogElement({ card: newerCard }));

    expect(screen.getByText("Ship the release today")).toBeInTheDocument();
  });

  it("shows a different card's values over the edits on the card before it", () => {
    const { rerender } = render(dialogElement());
    fireEvent.click(screen.getByRole("button", { name: "Edit card" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "A title I am still typing" },
    });

    rerender(
      dialogElement({ card: { ...card, id: "c2", title: "Another card" } }),
    );

    expect(screen.getByText("Another card")).toBeInTheDocument();
    expect(
      screen.queryByDisplayValue("A title I am still typing"),
    ).not.toBeInTheDocument();
  });

  it("shows the newer version once the edits are reverted", () => {
    const { rerender } = render(dialogElement());
    fireEvent.click(screen.getByRole("button", { name: "Edit card" }));
    const title = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Title",
    });
    fireEvent.change(title, { target: { value: "A title I am still typing" } });

    rerender(dialogElement({ card: newerCard }));
    expect(title).toHaveValue("A title I am still typing");

    fireEvent.change(title, { target: { value: "Ship the release" } });

    expect(screen.getByText("Ship the release today")).toBeInTheDocument();
    expect(screen.getByText("The board's copy")).toBeInTheDocument();
  });

  it("keeps a Label change when a newer version of the card arrives", () => {
    const labels: KanbanLabel[] = [
      { id: "l1", name: "Bug", color: "#ef4444" },
      { id: "l2", name: "UI", color: "#3b82f6" },
    ];
    const onSave = vi.fn<SaveHandler>();
    const { rerender } = render(dialogElement({ labels, onSave }));

    fireEvent.click(screen.getByText("Bug"));
    rerender(dialogElement({ labels, card: newerCard, onSave }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).toHaveBeenCalledWith(
      "c1",
      expect.objectContaining({ labelIds: ["l1"] }),
    );
  });

  it("groups the label toggles under an accessible name", () => {
    const labels: KanbanLabel[] = [
      { id: "l1", name: "Bug", color: "#ef4444" },
      { id: "l2", name: "UI", color: "#3b82f6" },
    ];
    render(dialogElement({ labels }));

    expect(screen.getByRole("group", { name: "Labels" })).toBeInTheDocument();
  });

  it("toggles an unselected label on with Space", async () => {
    const labels: KanbanLabel[] = [
      { id: "l1", name: "Bug", color: "#ef4444" },
      { id: "l2", name: "UI", color: "#3b82f6" },
    ];
    render(dialogElement({ labels }));
    const user = userEvent.setup();

    const toggle = screen.getByRole("button", { name: "Bug" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    toggle.focus();
    await user.keyboard(" ");

    expect(toggle).toHaveAttribute("aria-pressed", "true");
  });

  it("toggles a selected label off with Enter", async () => {
    const labels: KanbanLabel[] = [
      { id: "l1", name: "Bug", color: "#ef4444" },
      { id: "l2", name: "UI", color: "#3b82f6" },
    ];
    render(dialogElement({ labels, card: { ...card, labelIds: ["l1"] } }));
    const user = userEvent.setup();

    const toggle = screen.getByRole("button", { name: "Bug" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    toggle.focus();
    await user.keyboard("{Enter}");

    expect(toggle).toHaveAttribute("aria-pressed", "false");
  });

  it("leaves a remote Column move alone when saving other edits", () => {
    const onSave = vi.fn<SaveHandler>();
    const { rerender } = render(dialogElement({ columnId: "col1", onSave }));
    fireEvent.click(screen.getByRole("button", { name: "Edit card" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "A title I am still typing" },
    });

    rerender(
      dialogElement({
        card: { ...newerCard, title: card.title },
        columnId: "col2",
        onSave,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).toHaveBeenCalledWith("c1", {
      title: "A title I am still typing",
      body: "Details",
      labelIds: [],
      assignees: [],
      dueDate: null,
      priority: "none",
    });
  });

  it("reopens on the card's values after the edits are discarded", () => {
    const { rerender } = render(dialogElement());
    fireEvent.click(screen.getByRole("button", { name: "Edit card" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "A title I am still typing" },
    });

    rerender(dialogElement({ card: null, open: false }));
    rerender(dialogElement());

    expect(screen.getByText("Ship the release")).toBeInTheDocument();
    expect(
      screen.queryByDisplayValue("A title I am still typing"),
    ).not.toBeInTheDocument();
  });
});

describe("KanbanCardDialog comment drafts across card updates", () => {
  const updatedCard = {
    ...card,
    updatedAt: new Date("2026-01-02").toISOString(),
  };

  it("keeps a comment draft when the open card is updated server-side", () => {
    const { rerender } = render(dialogElement());
    fireEvent.change(screen.getByRole("textbox", { name: "Add a comment" }), {
      target: { value: "Work in progress" },
    });

    rerender(dialogElement({ card: updatedCard }));

    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: "Add a comment",
      }),
    ).toHaveValue("Work in progress");
  });

  it("keeps a comment edit open with its text when the open card is updated", () => {
    comments = [existingComment];
    const { rerender } = render(dialogElement());
    fireEvent.click(
      screen.getByRole("button", { name: /^Edit comment by Bob/ }),
    );
    fireEvent.change(screen.getByDisplayValue("First comment"), {
      target: { value: "Still editing" },
    });

    rerender(dialogElement({ card: updatedCard }));

    expect(screen.getByDisplayValue("Still editing")).toBeInTheDocument();
  });

  it("keeps a comment draft when the open card moves to another column", () => {
    const { rerender } = render(dialogElement({ columnId: "col1" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Add a comment" }), {
      target: { value: "Draft while moving" },
    });

    rerender(dialogElement({ card: updatedCard, columnId: "col2" }));

    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: "Add a comment",
      }),
    ).toHaveValue("Draft while moving");
  });

  it("starts a different card with an empty draft and no comment being edited", () => {
    comments = [existingComment];
    const { rerender } = render(dialogElement());
    fireEvent.change(screen.getByRole("textbox", { name: "Add a comment" }), {
      target: { value: "Draft for c1" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /^Edit comment by Bob/ }),
    );

    rerender(
      dialogElement({ card: { ...card, id: "c2", title: "Another card" } }),
    );

    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: "Add a comment",
      }),
    ).toHaveValue("");
    expect(screen.queryByDisplayValue("First comment")).not.toBeInTheDocument();
  });

  it("starts a reopened card with an empty draft", () => {
    const { rerender } = render(dialogElement());
    fireEvent.change(screen.getByRole("textbox", { name: "Add a comment" }), {
      target: { value: "Draft" },
    });

    rerender(dialogElement({ card: null, open: false }));
    rerender(dialogElement());

    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: "Add a comment",
      }),
    ).toHaveValue("");
  });
});

describe("KanbanCardDialog comment actions", () => {
  it("names each comment's Edit and Delete after the comment they act on", () => {
    comments = [
      existingComment,
      { ...existingComment, id: "cm2", createdByName: "Carol" },
    ];
    renderDialog();

    expect(
      screen.getByRole("button", { name: /^Edit comment by Bob/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Edit comment by Carol/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Delete comment by Carol/ }),
    ).toBeInTheDocument();
  });
});

describe("KanbanCardDialog delete comment", () => {
  it("shows the backend's reason inline, keeps the dialog open, and does not revalidate when refused", async () => {
    comments = [existingComment];
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(409, { error: "Comment already deleted" }),
      );
    vi.stubGlobal("fetch", fetchMock);

    renderDialog();
    const confirmDialog = await openCommentDeleteConfirm();
    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Delete" }),
    );

    expect(
      await within(confirmDialog).findByText("Comment already deleted"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: "Delete comment" }),
    ).toBeInTheDocument();
    expect(toastErrorSpy).not.toHaveBeenCalled();
    expect(mutateCommentsSpy).not.toHaveBeenCalled();
    expect(screen.getByText("First comment")).toBeInTheDocument();
  });

  it("returns focus to the comment's Delete button when cancelled", async () => {
    comments = [existingComment];
    renderDialog();

    const confirmDialog = await openCommentDeleteConfirm();
    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Cancel" }),
    );

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Delete comment" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("button", { name: /^Delete comment by Bob/ }),
    ).toHaveFocus();
  });

  it("removes the comment and closes the confirm dialog on success", async () => {
    comments = [existingComment];
    stubAcceptedSave();
    renderDialog();

    const confirmDialog = await openCommentDeleteConfirm();
    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Delete" }),
    );

    await waitFor(() => expect(mutateCommentsSpy).toHaveBeenCalledOnce());
    expect(
      screen.queryByRole("dialog", { name: "Delete comment" }),
    ).not.toBeInTheDocument();
    expect(toastErrorSpy).not.toHaveBeenCalled();
  });
});

describe("KanbanCardDialog delete card", () => {
  it("shows a refusal inline, keeps both dialogs open, and does not toast", async () => {
    const onDelete = vi.fn().mockResolvedValue({
      outcome: "forbidden",
      message: "Only the owner can delete this card",
    });
    renderDialog(() => {}, onDelete);

    const confirmDialog = await openCardDeleteConfirm();
    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Delete" }),
    );

    expect(
      await within(confirmDialog).findByText(
        "Only the owner can delete this card",
      ),
    ).toBeInTheDocument();
    expect(onDelete).toHaveBeenCalledWith("c1");
    expect(toastErrorSpy).not.toHaveBeenCalled();
    expect(screen.getByText("Ship the release")).toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: "Delete card" }),
    ).toBeInTheDocument();
  });

  it("closes the confirm dialog on success", async () => {
    const onDelete = vi.fn(acceptedDelete);
    renderDialog(() => {}, onDelete);

    const confirmDialog = await openCardDeleteConfirm();
    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Delete" }),
    );

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Delete card" }),
      ).not.toBeInTheDocument(),
    );
    expect(onDelete).toHaveBeenCalledWith("c1");
    expect(toastErrorSpy).not.toHaveBeenCalled();
  });

  it("cancels back to the card dialog without tripping the unsaved-changes guard", async () => {
    const onOpenChange = vi.fn();
    renderDialog(onOpenChange);
    fireEvent.click(screen.getByRole("button", { name: "Edit card" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "Renamed" },
    });

    const confirmDialog = await openCardDeleteConfirm();
    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Cancel" }),
    );

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Delete card" }),
      ).not.toBeInTheDocument(),
    );
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(
      screen.queryByText("Discard unsaved changes?"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Renamed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toHaveFocus();
  });
});

describe("KanbanCardDialog details scroll area", () => {
  it("stops its children shrinking", () => {
    renderDialog();

    expect(screen.getByTestId("card-details-scroll")).toHaveClass(
      "[&>*]:shrink-0",
    );
  });
});

describe("KanbanCardDialog mobile composition", () => {
  it("composes the same sections into tabs instead of the desktop split", () => {
    setViewportWidth(375);
    comments = [existingComment];

    renderDialog();

    expect(screen.getByRole("tab", { name: "Details" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Comments" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "History" })).toBeInTheDocument();
    expect(screen.getByText("Ship the release")).toBeInTheDocument();
    expect(screen.getByText("Priority")).toBeInTheDocument();

    expect(
      screen.queryByRole("textbox", { name: "Add a comment" }),
    ).not.toBeInTheDocument();
    openTab("Comments");
    expect(screen.getByText("First comment")).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: "Add a comment" }),
    ).toBeInTheDocument();
  });
});

describe("KanbanCardDialog mobile comments", () => {
  it("keeps a comment draft when the user switches tabs and back", () => {
    setViewportWidth(375);
    renderDialog();

    openTab("Comments");
    fireEvent.change(screen.getByRole("textbox", { name: "Add a comment" }), {
      target: { value: "Half-written" },
    });
    openTab("Details");
    expect(
      screen.queryByRole("textbox", { name: "Add a comment" }),
    ).not.toBeInTheDocument();

    openTab("Comments");
    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: "Add a comment",
      }),
    ).toHaveValue("Half-written");
  });

  it("adds a comment from the Comments tab", async () => {
    setViewportWidth(375);
    const fetchMock = stubAcceptedSave({ id: "cm2" });
    renderDialog();

    openTab("Comments");
    fireEvent.change(screen.getByRole("textbox", { name: "Add a comment" }), {
      target: { value: "A new comment" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(fetchMock.mock.calls[0][0]).toContain(
      "/boards/b1/cards/c1/comments",
    );
    expect(
      expectSentBodyToMatchSchema(fetchMock, kanbanCardCommentCreateSchema),
    ).toEqual({ body: "A new comment" });
    await waitFor(() => expect(mutateCommentsSpy).toHaveBeenCalledOnce());
  });

  it("edits a comment from the Comments tab", async () => {
    setViewportWidth(375);
    comments = [existingComment];
    const fetchMock = stubAcceptedSave({ id: "cm1" });
    renderDialog();

    openTab("Comments");
    fireEvent.click(
      screen.getByRole("button", { name: /^Edit comment by Bob/ }),
    );
    fireEvent.change(screen.getByDisplayValue("First comment"), {
      target: { value: "Edited comment" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(fetchMock.mock.calls[0][0]).toContain(
      "/boards/b1/cards/c1/comments/cm1",
    );
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "PATCH" });
    expect(
      expectSentBodyToMatchSchema(fetchMock, kanbanCardCommentUpdateSchema),
    ).toEqual({ body: "Edited comment" });
    await waitFor(() => expect(mutateCommentsSpy).toHaveBeenCalledOnce());
  });

  it("deletes a comment from the Comments tab", async () => {
    setViewportWidth(375);
    comments = [existingComment];
    stubAcceptedSave();
    renderDialog();

    openTab("Comments");
    const confirmDialog = await openCommentDeleteConfirm();
    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Delete" }),
    );

    await waitFor(() => expect(mutateCommentsSpy).toHaveBeenCalledOnce());
  });

  it("treats a drafted comment as unsaved on the narrow layout", () => {
    setViewportWidth(375);
    const onOpenChange = vi.fn();
    renderDialog(onOpenChange);

    openTab("Comments");
    fireEvent.change(screen.getByRole("textbox", { name: "Add a comment" }), {
      target: { value: "Draft" },
    });
    openTab("Details");
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);

    expect(screen.getByText("Discard unsaved changes?")).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe("KanbanCardDialog close with unsaved changes", () => {
  const close = () =>
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);

  it("closes at once with nothing changed", () => {
    const onOpenChange = vi.fn();
    renderDialog(onOpenChange);

    close();

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(
      screen.queryByText("Discard unsaved changes?"),
    ).not.toBeInTheDocument();
  });

  it("prompts for a changed field, staying open on Keep editing", () => {
    const onOpenChange = vi.fn();
    renderDialog(onOpenChange);
    fireEvent.click(screen.getByRole("button", { name: "Edit card" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "Renamed" },
    });

    close();
    expect(screen.getByText("Discard unsaved changes?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByText("Renamed")).toBeInTheDocument();
  });

  it("does not prompt once a changed field is reverted", () => {
    const onOpenChange = vi.fn();
    renderDialog(onOpenChange);
    fireEvent.click(screen.getByRole("button", { name: "Edit card" }));
    const title = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Renamed" } });
    fireEvent.change(title, { target: { value: "Ship the release" } });

    close();

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("prompts for an unsent comment draft and closes on Discard", () => {
    const onOpenChange = vi.fn();
    renderDialog(onOpenChange);
    fireEvent.change(screen.getByRole("textbox", { name: "Add a comment" }), {
      target: { value: "Draft" },
    });

    close();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("prompts for a comment mid-edit", () => {
    comments = [existingComment];
    const onOpenChange = vi.fn();
    renderDialog(onOpenChange);
    fireEvent.click(
      screen.getByRole("button", { name: /^Edit comment by Bob/ }),
    );

    close();

    expect(screen.getByText("Discard unsaved changes?")).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
