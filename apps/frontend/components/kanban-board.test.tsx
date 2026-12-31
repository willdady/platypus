import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
  within,
} from "@testing-library/react";
import {
  kanbanCardCreateSchema,
  kanbanCardMoveSchema,
  kanbanCardUpdateSchema,
  kanbanColumnCreateSchema,
  kanbanColumnReorderSchema,
  kanbanColumnUpdateSchema,
  type KanbanBoardState,
  type KanbanCard,
  type KanbanCardComment,
  type KanbanColumn,
} from "@platypus/schemas";
import type { z } from "zod";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  const listeners = new Set<() => void>();
  const nativeReplaceState = window.history.replaceState.bind(window.history);
  window.history.replaceState = (...args) => {
    nativeReplaceState(...args);
    listeners.forEach((listener) => listener());
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const router = { replace, push: vi.fn() };
  return {
    useSearchParams: () => {
      const search = React.useSyncExternalStore(
        subscribe,
        () => window.location.search,
      );
      return React.useMemo(() => new URLSearchParams(search), [search]);
    },
    useRouter: () => router,
    usePathname: () => "/org1/workspace/ws1/boards/board-1",
  };
});

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "http://test",
  useAuth: () => ({ user: { id: "u1", name: "Tester" } }),
}));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    error: (...args: unknown[]) => {
      toastError(...args);
    },
    success: (...args: unknown[]) => {
      toastSuccess(...args);
    },
  },
}));

let boardState: KanbanBoardState;
let boardLoaded = true;
let boardError: unknown;
const mutateBoard = vi.fn();
let cardComments: KanbanCardComment[] = [];
const mutateCardComments = vi.fn();

vi.mock("swr", () => ({
  useSWRConfig: () => ({ cache: new Map() }),
  __esModule: true,
  default: (key: unknown) => {
    if (!key) return { data: undefined, error: undefined, mutate: vi.fn() };
    if (typeof key === "string" && key.endsWith("/state")) {
      return {
        data: boardLoaded ? boardState : undefined,
        error: boardError,
        mutate: mutateBoard,
      };
    }
    if (typeof key === "string" && key.includes("/comments")) {
      return {
        data: { results: cardComments },
        error: undefined,
        mutate: mutateCardComments,
      };
    }
    return { data: { results: [] }, error: undefined, mutate: vi.fn() };
  },
}));

const dragHandlers: {
  onDragStart?: (event: unknown) => void;
  onDragOver?: (event: unknown) => void;
  onDragEnd?: (event: unknown) => void;
  onDragCancel?: (event: unknown) => void;
} = {};

vi.mock("@dnd-kit/core", async () => {
  const actual =
    await vi.importActual<typeof import("@dnd-kit/core")>("@dnd-kit/core");
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    DndContext: (props: Record<string, unknown>) => {
      dragHandlers.onDragStart = props.onDragStart as (e: unknown) => void;
      dragHandlers.onDragOver = props.onDragOver as (e: unknown) => void;
      dragHandlers.onDragEnd = props.onDragEnd as (e: unknown) => void;
      dragHandlers.onDragCancel = props.onDragCancel as (e: unknown) => void;
      return React.createElement(actual.DndContext, props);
    },
  };
});

const { sortableRenders } = vi.hoisted(() => ({
  sortableRenders: new Map<string, number>(),
}));

vi.mock("@dnd-kit/sortable", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@dnd-kit/sortable")>();
  return {
    ...actual,
    useSortable: (args: Parameters<typeof actual.useSortable>[0]) => {
      const id = String(args.id);
      sortableRenders.set(id, (sortableRenders.get(id) ?? 0) + 1);
      return actual.useSortable(args);
    },
  };
});

import { KanbanBoard } from "./kanban-board";
import { HeaderActionsProvider, HeaderActionsSlot } from "./header-actions";
import {
  expectSentBodyToMatchSchema,
  firePageShow,
  selectOption,
  stubAcceptedSave,
  stubPendingSave,
  stubRejectedSave,
  stubSaveSequence,
} from "@/test/test-utils";

function makeCard(overrides: Partial<KanbanCard> = {}): KanbanCard {
  return {
    id: "card-1",
    columnId: "col-1",
    title: "A card",
    body: null,
    labelIds: [],
    assignees: [],
    dueDate: null,
    priority: "none",
    position: 1,
    createdByUserId: null,
    createdByAgentId: null,
    lastEditedByUserId: null,
    lastEditedByAgentId: null,
    createdByName: null,
    lastEditedByName: null,
    resolvedAssignees: [],
    commentCount: 0,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    ...overrides,
  };
}

function makeComment(
  overrides: Partial<KanbanCardComment> = {},
): KanbanCardComment {
  return {
    id: "cm1",
    body: "First comment",
    createdByName: "Bob",
    createdAt: new Date("2026-01-01"),
    ...overrides,
  } as unknown as KanbanCardComment;
}

function makeColumn(
  overrides: Partial<KanbanColumn> = {},
  cards: KanbanCard[] = [],
): KanbanColumn & { cards: KanbanCard[] } {
  return {
    id: "col-1",
    boardId: "board-1",
    name: "To Do",
    position: 1,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    cards,
    ...overrides,
  };
}

function makeBoardState(
  columns: (KanbanColumn & { cards: KanbanCard[] })[],
): KanbanBoardState {
  return {
    board: {
      id: "board-1",
      workspaceId: "ws1",
      name: "Test Board",
      description: null,
      labels: [],
      createdAt: new Date("2026-01-01"),
      updatedAt: new Date("2026-01-01"),
    },
    columns,
  };
}

function renderBoard() {
  return render(
    <HeaderActionsProvider>
      <header data-testid="top-bar">
        <HeaderActionsSlot side="start" />
        <HeaderActionsSlot />
      </header>
      <KanbanBoard boardId="board-1" orgId="org1" workspaceId="ws1" />
    </HeaderActionsProvider>,
  );
}

function openColumnMenuItem(columnName: string, itemText: string) {
  const trigger = screen.getByRole("button", {
    name: `Actions for ${columnName}`,
  });
  fireEvent.pointerDown(trigger, { pointerId: 1, button: 0 });
  fireEvent.pointerUp(trigger, { pointerId: 1, button: 0 });
  fireEvent.click(trigger);
  return screen.findByText(itemText).then((item) => fireEvent.click(item));
}

afterEach(() => {
  window.history.replaceState(null, "", "/");
  cardComments = [];
  mutateCardComments.mockReset();
});

describe("KanbanBoard transport", () => {
  beforeEach(() => {
    replace.mockReset();
    toastSuccess.mockReset();
    toastError.mockReset();
    mutateBoard.mockReset();
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn().mockReturnValue(false);
    Element.prototype.releasePointerCapture = vi.fn();
    Element.prototype.setPointerCapture = vi.fn();
  });

  it("puts the board switcher and Board settings in the top bar", () => {
    boardState = makeBoardState([makeColumn()]);
    renderBoard();

    const topBar = within(screen.getByTestId("top-bar"));
    expect(topBar.getByRole("button", { name: "Test Board" })).toBeVisible();
    expect(
      topBar.getByRole("link", { name: "Board settings" }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/boards/board-1/settings");
  });

  it("offers Create board in the board switcher", async () => {
    boardState = makeBoardState([makeColumn()]);
    renderBoard();

    const trigger = screen.getByRole("button", { name: "Test Board" });
    fireEvent.pointerDown(trigger, { pointerId: 1, button: 0 });
    fireEvent.pointerUp(trigger, { pointerId: 1, button: 0 });
    fireEvent.click(trigger);

    expect(
      await screen.findByRole("menuitem", { name: "Create board" }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/boards/create");
  });

  it("draws no rule above Create board when there is no other board", async () => {
    boardState = makeBoardState([makeColumn()]);
    renderBoard();

    const trigger = screen.getByRole("button", { name: "Test Board" });
    fireEvent.pointerDown(trigger, { pointerId: 1, button: 0 });
    fireEvent.pointerUp(trigger, { pointerId: 1, button: 0 });
    fireEvent.click(trigger);

    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("separator")).not.toBeInTheDocument();
  });

  const DIALOG_FLOWS: {
    name: string;
    heading: string;
    perform: (value: string) => Promise<void> | void;
    url: string;
    input: { accepted: string; refused: string };
    request: Record<string, unknown>;
    schema?: z.ZodType;
    accepted: { status: number; body: unknown };
    refused: { status: number; error: string };
  }[] = [
    {
      name: "column create",
      heading: "Add column",
      perform: (value) => {
        fireEvent.click(screen.getByRole("button", { name: /add column/i }));
        fireEvent.change(screen.getByPlaceholderText("Enter column name"), {
          target: { value },
        });
        fireEvent.click(screen.getByRole("button", { name: "Add column" }));
      },
      url: "http://test/organizations/org1/workspaces/ws1/boards/board-1/columns",
      input: { accepted: "In Review", refused: "To Do" },
      request: {
        method: "POST",
        credentials: "include",
        body: JSON.stringify({ name: "In Review" }),
      },
      schema: kanbanColumnCreateSchema,
      accepted: { status: 201, body: { id: "col-2", name: "In Review" } },
      refused: {
        status: 409,
        error: "A column with this name already exists on the board",
      },
    },
    {
      name: "card create",
      heading: "Add card",
      perform: (value) => {
        fireEvent.click(screen.getByRole("button", { name: /add card/i }));
        fireEvent.change(screen.getByPlaceholderText("Enter card title"), {
          target: { value },
        });
        fireEvent.click(screen.getByRole("button", { name: "Add card" }));
      },
      url: "http://test/organizations/org1/workspaces/ws1/boards/board-1/columns/col-1/cards",
      input: { accepted: "New task", refused: "New task" },
      request: {
        method: "POST",
        body: JSON.stringify({ title: "New task" }),
      },
      schema: kanbanCardCreateSchema,
      accepted: { status: 201, body: { id: "card-2" } },
      refused: { status: 404, error: "Column not found" },
    },
    {
      name: "column edit",
      heading: "Edit column",
      perform: async (value) => {
        await openColumnMenuItem("To Do", "Edit");
        fireEvent.change(
          await screen.findByPlaceholderText("Enter column name"),
          { target: { value } },
        );
        fireEvent.click(screen.getByRole("button", { name: "Save" }));
      },
      url: "http://test/organizations/org1/workspaces/ws1/boards/board-1/columns/col-1",
      input: { accepted: "Doing", refused: "Duplicate" },
      request: { method: "PUT", body: JSON.stringify({ name: "Doing" }) },
      schema: kanbanColumnUpdateSchema,
      accepted: { status: 200, body: { id: "col-1", name: "Doing" } },
      refused: {
        status: 409,
        error: "A column with this name already exists on the board",
      },
    },
    {
      name: "column delete",
      heading: "Delete column",
      perform: async () => {
        await openColumnMenuItem("To Do", "Delete");
        fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
      },
      url: "http://test/organizations/org1/workspaces/ws1/boards/board-1/columns/col-1",
      input: { accepted: "", refused: "" },
      request: { method: "DELETE" },
      accepted: { status: 200, body: { message: "Column deleted" } },
      refused: { status: 404, error: "Column not found" },
    },
  ];

  describe.each(DIALOG_FLOWS)(
    "$name",
    ({
      name,
      heading,
      perform,
      url,
      input,
      request,
      schema,
      accepted,
      refused,
    }) => {
      beforeEach(() => {
        boardState = makeBoardState([makeColumn()]);
      });

      it("sends the write and closes the dialog on success", async () => {
        const fetchMock = stubAcceptedSave(accepted.body, accepted.status);

        renderBoard();
        await perform(input.accepted);

        await waitFor(() =>
          expect(fetchMock).toHaveBeenCalledWith(
            url,
            expect.objectContaining(request),
          ),
        );
        if (schema) expectSentBodyToMatchSchema(fetchMock, schema);
        await waitFor(() =>
          expect(
            screen.queryByRole("heading", { name: heading }),
          ).not.toBeInTheDocument(),
        );
        expect(toastError).not.toHaveBeenCalled();
      });

      const refusalIsInline = name === "column delete";

      it.runIf(!refusalIsInline)(
        "shows the backend's reason and keeps the dialog open on failure",
        async () => {
          stubRejectedSave(refused.error, refused.status);

          renderBoard();
          await perform(input.refused);

          await waitFor(() =>
            expect(toastError).toHaveBeenCalledWith(refused.error),
          );
          expect(
            screen.getByRole("heading", { name: heading }),
          ).toBeInTheDocument();
        },
      );

      it.runIf(refusalIsInline)(
        "shows a refused delete inline and keeps the dialog open",
        async () => {
          stubRejectedSave(refused.error, refused.status);

          renderBoard();
          await perform(input.refused);

          expect(await screen.findByText(refused.error)).toBeInTheDocument();
          expect(toastError).not.toHaveBeenCalled();
          expect(
            screen.getByRole("heading", { name: heading }),
          ).toBeInTheDocument();
        },
      );
    },
  );

  it("won't delete a column that still has cards", async () => {
    boardState = makeBoardState([makeColumn({ id: "col-1" }, [makeCard()])]);
    const fetchMock = stubAcceptedSave({ message: "Column deleted" });

    renderBoard();
    await openColumnMenuItem("To Do", "Delete");

    expect(
      await screen.findByText(/Cannot delete this column/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringMatching(/\/columns\/col-1$/),
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  describe("column move", () => {
    beforeEach(() => {
      boardState = makeBoardState([
        makeColumn({ id: "col-1", name: "To Do", position: 1 }),
        makeColumn({ id: "col-2", name: "Done", position: 2 }),
      ]);
    });

    function columnOrder() {
      return screen.getAllByText(/^(To Do|Done)$/).map((el) => el.textContent);
    }

    it("orders Edit, the moves, then a destructive Delete", async () => {
      renderBoard();

      const trigger = screen.getByRole("button", {
        name: "Actions for To Do",
      });
      fireEvent.pointerDown(trigger, { pointerId: 1, button: 0 });
      fireEvent.pointerUp(trigger, { pointerId: 1, button: 0 });
      fireEvent.click(trigger);

      await screen.findByText("Move column right");
      expect(
        screen.getAllByRole("menuitem").map((item) => item.textContent?.trim()),
      ).toEqual(["Edit", "Move column left", "Move column right", "Delete"]);
      expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveAttribute(
        "data-variant",
        "destructive",
      );
    });

    it("disables each move at its end of the row", async () => {
      renderBoard();

      const openMenu = (columnName: string) => {
        const trigger = screen.getByRole("button", {
          name: `Actions for ${columnName}`,
        });
        fireEvent.pointerDown(trigger, { pointerId: 1, button: 0 });
        fireEvent.pointerUp(trigger, { pointerId: 1, button: 0 });
        fireEvent.click(trigger);
        return screen.findByRole("menu");
      };

      await openMenu("To Do");
      expect(
        screen.getByRole("menuitem", { name: "Move column left" }),
      ).toHaveAttribute("data-disabled");
      expect(
        screen.getByRole("menuitem", { name: "Move column right" }),
      ).not.toHaveAttribute("data-disabled");

      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
      await waitFor(() =>
        expect(screen.queryByRole("menu")).not.toBeInTheDocument(),
      );

      await openMenu("Done");
      expect(
        screen.getByRole("menuitem", { name: "Move column left" }),
      ).not.toHaveAttribute("data-disabled");
      expect(
        screen.getByRole("menuitem", { name: "Move column right" }),
      ).toHaveAttribute("data-disabled");
    });

    async function moveFirstColumnRight() {
      const trigger = screen.getByRole("button", { name: "Actions for To Do" });
      fireEvent.pointerDown(trigger, { pointerId: 1, button: 0 });
      fireEvent.pointerUp(trigger, { pointerId: 1, button: 0 });
      fireEvent.click(trigger);
      const moveRight = await screen.findByText("Move column right");
      fireEvent.click(moveRight);
    }

    it("reorders on success without a rollback or error toast", async () => {
      const fetchMock = stubAcceptedSave({ message: "Columns reordered" });

      renderBoard();
      await moveFirstColumnRight();

      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith(
          "http://test/organizations/org1/workspaces/ws1/boards/board-1/columns/reorder",
          expect.objectContaining({
            method: "PUT",
            body: JSON.stringify({ columnIds: ["col-2", "col-1"] }),
          }),
        ),
      );
      expect(
        expectSentBodyToMatchSchema(fetchMock, kanbanColumnReorderSchema),
      ).toEqual({ columnIds: ["col-2", "col-1"] });
      await waitFor(() => expect(columnOrder()).toEqual(["Done", "To Do"]));
      expect(toastError).not.toHaveBeenCalled();
    });

    it("reorders on a column drag", async () => {
      const fetchMock = stubAcceptedSave({ message: "Columns reordered" });

      renderBoard();
      const active = {
        id: "col-1",
        data: { current: { type: "column" } },
        rect: { current: { translated: null, initial: null } },
      };
      act(() => {
        dragHandlers.onDragStart?.({ active });
      });
      act(() => {
        dragHandlers.onDragEnd?.({
          active,
          over: { id: "col-2", rect: { top: 0, height: 10 } },
        });
      });

      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith(
          "http://test/organizations/org1/workspaces/ws1/boards/board-1/columns/reorder",
          expect.objectContaining({
            method: "PUT",
            body: JSON.stringify({ columnIds: ["col-2", "col-1"] }),
          }),
        ),
      );
      expect(
        expectSentBodyToMatchSchema(fetchMock, kanbanColumnReorderSchema),
      ).toEqual({ columnIds: ["col-2", "col-1"] });
      await waitFor(() => expect(columnOrder()).toEqual(["Done", "To Do"]));
    });

    it("rolls the board back and reports the error on failure", async () => {
      stubRejectedSave("Only the workspace owner can perform this action", 403);

      renderBoard();
      await moveFirstColumnRight();

      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "Only the workspace owner can perform this action",
        ),
      );
      await waitFor(() => expect(columnOrder()).toEqual(["To Do", "Done"]));
    });
  });

  describe("card drag", () => {
    beforeEach(() => {
      boardState = makeBoardState([
        makeColumn({ id: "col-1", name: "In Progress" }, [
          makeCard({ id: "card-1", columnId: "col-1" }),
        ]),
        makeColumn({ id: "col-2", name: "Done" }, []),
      ]);
    });

    function dropCardOnDoneColumn() {
      const active = {
        id: "card-1",
        data: { current: { type: "card" } },
        rect: { current: { translated: null, initial: null } },
      };
      dragHandlers.onDragStart?.({ active });
      dragHandlers.onDragEnd?.({
        active,
        over: { id: "col-2", rect: { top: 0, height: 10 } },
      });
    }

    it("sends the origin column after drag-over moved the card locally", async () => {
      const fetchMock = stubAcceptedSave({ id: "card-1" });

      renderBoard();
      const active = {
        id: "card-1",
        data: { current: { type: "card" } },
        rect: { current: { translated: null, initial: null } },
      };
      const over = { id: "col-2", rect: { top: 0, height: 10 } };
      act(() => {
        dragHandlers.onDragStart?.({ active });
        dragHandlers.onDragOver?.({ active, over });
      });
      act(() => {
        dragHandlers.onDragEnd?.({ active, over });
      });

      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain("/cards/card-1/move");
      expect(
        expectSentBodyToMatchSchema(fetchMock, kanbanCardMoveSchema),
      ).toMatchObject({
        columnId: "col-2",
        expectedColumnId: "col-1",
      });
    });

    it("puts the card back when the drag is cancelled, and takes refreshes again", async () => {
      const fetchMock = stubAcceptedSave({ id: "card-1" });
      const cardIn = (name: string) =>
        within(screen.getByRole("region", { name })).queryByText("A card");

      const { rerender } = renderBoard();
      const active = {
        id: "card-1",
        data: { current: { type: "card" } },
        rect: { current: { translated: null, initial: null } },
      };
      const over = { id: "col-2", rect: { top: 0, height: 10 } };
      act(() => {
        dragHandlers.onDragStart?.({ active });
        dragHandlers.onDragOver?.({ active, over });
      });
      expect(cardIn("Done")).toBeInTheDocument();
      act(() => {
        dragHandlers.onDragCancel?.({ active, over });
      });
      expect(cardIn("In Progress")).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();

      boardState = makeBoardState([
        makeColumn({ id: "col-1", name: "In Progress" }, [
          makeCard({ id: "card-1", columnId: "col-1", title: "Refreshed" }),
        ]),
        makeColumn({ id: "col-2", name: "Done" }, []),
      ]);
      rerender(
        <KanbanBoard boardId="board-1" orgId="org1" workspaceId="ws1" />,
      );
      expect(screen.getByText("Refreshed")).toBeInTheDocument();
    });

    it("sends the column the card was dragged from", async () => {
      const fetchMock = stubAcceptedSave({ id: "card-1" });

      renderBoard();
      dropCardOnDoneColumn();

      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain("/cards/card-1/move");
      expect(
        expectSentBodyToMatchSchema(fetchMock, kanbanCardMoveSchema),
      ).toMatchObject({
        columnId: "col-2",
        expectedColumnId: "col-1",
      });
    });

    it("explains a refused drag and re-syncs the board", async () => {
      stubRejectedSave("Card is no longer in the expected column", 409);

      renderBoard();
      dropCardOnDoneColumn();

      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "This card was moved by someone else. Your change was not applied.",
        ),
      );
      expect(mutateBoard).toHaveBeenCalled();
    });
  });

  describe("drag-over render isolation", () => {
    beforeEach(() => {
      sortableRenders.clear();
      boardState = makeBoardState([
        makeColumn({ id: "col-1", name: "In Progress" }, [
          makeCard({ id: "card-1", columnId: "col-1", title: "Card one" }),
          makeCard({ id: "card-2", columnId: "col-1", title: "Card two" }),
        ]),
        makeColumn({ id: "col-2", name: "Done" }, [
          makeCard({ id: "card-3", columnId: "col-2" }),
        ]),
        makeColumn({ id: "col-3", name: "Later" }, [
          makeCard({ id: "card-4", columnId: "col-3" }),
        ]),
      ]);
    });

    function cardOrder() {
      const column = screen.getByRole("region", { name: "In Progress" });
      return within(column)
        .getAllByText(/^Card (one|two)$/)
        .map((el) => el.textContent);
    }

    async function dragOverFrame(active: unknown, over: unknown) {
      await act(async () => {
        dragHandlers.onDragOver?.({ active, over });
        await new Promise((resolve) =>
          requestAnimationFrame(() => resolve(null)),
        );
      });
    }

    it("re-renders only the column a drag-over reordered cards in", async () => {
      renderBoard();
      sortableRenders.clear();

      const active = {
        id: "card-1",
        data: { current: { type: "card" } },
        rect: { current: { translated: null, initial: null } },
      };
      act(() => {
        dragHandlers.onDragStart?.({ active });
      });
      sortableRenders.clear();

      const over = { id: "card-2", rect: { top: 0, height: 10 } };
      await dragOverFrame(active, over);
      expect(cardOrder()).toEqual(["Card two", "Card one"]);
      await dragOverFrame(active, over);
      expect(cardOrder()).toEqual(["Card one", "Card two"]);

      expect(sortableRenders.get("col-1")).toBeGreaterThan(0);
      expect(sortableRenders.get("col-2")).toBeUndefined();
      expect(sortableRenders.get("col-3")).toBeUndefined();
      expect(sortableRenders.get("card-3")).toBeUndefined();
    });
  });

  describe("card save and delete", () => {
    beforeEach(() => {
      boardState = makeBoardState([makeColumn({ id: "col-1" }, [makeCard()])]);
    });

    async function openCardDeleteConfirm() {
      fireEvent.click(screen.getByText("A card"));
      fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
      return screen.findByRole("dialog", { name: "Delete card" });
    }

    async function deleteCard() {
      const confirm = await openCardDeleteConfirm();
      fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));
    }

    const CARD_WRITES: {
      name: string;
      method: string;
      perform: () => Promise<void>;
    }[] = [
      {
        name: "save",
        method: "PATCH",
        perform: async () => {
          fireEvent.click(screen.getByText("A card"));
          fireEvent.click(await screen.findByRole("button", { name: "Save" }));
        },
      },
      {
        name: "delete",
        method: "DELETE",
        perform: deleteCard,
      },
    ];

    it.each(CARD_WRITES)(
      "sends the card $name and closes the card dialog on success",
      async ({ method, perform }) => {
        const fetchMock = stubAcceptedSave({ id: "card-1" });

        renderBoard();
        await perform();

        await waitFor(() =>
          expect(fetchMock).toHaveBeenCalledWith(
            "http://test/organizations/org1/workspaces/ws1/boards/board-1/cards/card-1",
            expect.objectContaining({ method }),
          ),
        );
        await waitFor(() =>
          expect(
            screen.queryByRole("button", { name: "Save" }),
          ).not.toBeInTheDocument(),
        );
      },
    );

    it("closes both dialogs, clears the card from the URL, and revalidates on a successful delete", async () => {
      const fetchMock = stubAcceptedSave();

      renderBoard();
      const confirm = await openCardDeleteConfirm();
      fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: "Delete card" }),
        ).not.toBeInTheDocument(),
      );
      expect(
        screen.queryByRole("button", { name: "Save" }),
      ).not.toBeInTheDocument();
      expect(window.location.search).toBe("");
      expect(mutateBoard).toHaveBeenCalled();
    });

    it("shows a failed save as a toast and keeps the card dialog open", async () => {
      stubRejectedSave("Card not found", 404);

      renderBoard();
      fireEvent.click(screen.getByText("A card"));
      fireEvent.click(await screen.findByRole("button", { name: "Save" }));

      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith("Card not found"),
      );
      expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    });

    it("shows a refused delete inline, keeps both dialogs open, and can retry", async () => {
      const fetchMock = stubRejectedSave("Card not found", 404);

      renderBoard();
      const confirm = await openCardDeleteConfirm();
      fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));

      expect(
        await within(confirm).findByText("Card not found"),
      ).toBeInTheDocument();
      expect(toastError).not.toHaveBeenCalled();
      expect(
        screen.getByRole("dialog", { name: "Delete card" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Save", hidden: true }),
      ).toBeInTheDocument();
      expect(new URLSearchParams(window.location.search).get("cardId")).toBe(
        "card-1",
      );

      fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    });

    describe("with a Column change", () => {
      beforeEach(() => {
        boardState = makeBoardState([
          makeColumn({ id: "col-1", name: "To Do" }, [makeCard()]),
          makeColumn({ id: "col-2", name: "Done" }),
        ]);
      });

      async function saveInDoneColumn() {
        fireEvent.click(screen.getByText("A card"));
        await screen.findByRole("button", { name: "Save" });
        await selectOption("To Do", "Done");
        fireEvent.click(screen.getByRole("button", { name: "Save" }));
      }

      it("updates the card, then moves it guarded by its current column", async () => {
        const fetchMock = stubAcceptedSave({ id: "card-1" });

        renderBoard();
        await saveInDoneColumn();

        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
        const [[updateUrl, update], [moveUrl]] = fetchMock.mock.calls as [
          string,
          RequestInit,
        ][];
        expect(updateUrl).toBe(
          "http://test/organizations/org1/workspaces/ws1/boards/board-1/cards/card-1",
        );
        expect(update.method).toBe("PATCH");
        expectSentBodyToMatchSchema(fetchMock, kanbanCardUpdateSchema, 0);
        expect(moveUrl).toBe(
          "http://test/organizations/org1/workspaces/ws1/boards/board-1/cards/card-1/move",
        );
        expect(
          expectSentBodyToMatchSchema(fetchMock, kanbanCardMoveSchema, 1),
        ).toEqual({
          columnId: "col-2",
          afterCardId: null,
          expectedColumnId: "col-1",
        });
        await waitFor(() =>
          expect(
            screen.queryByRole("button", { name: "Save" }),
          ).not.toBeInTheDocument(),
        );
      });

      it("says the changes saved but the card was not moved on a conflict, and closes", async () => {
        stubSaveSequence(
          { status: 200, body: { id: "card-1" } },
          {
            status: 409,
            body: { error: "Card is no longer in the expected column" },
          },
        );

        renderBoard();
        await saveInDoneColumn();

        await waitFor(() =>
          expect(toastError).toHaveBeenCalledWith(
            "Your changes were saved, but the card was not moved. This card was moved by someone else.",
          ),
        );
        expect(mutateBoard).toHaveBeenCalled();
        await waitFor(() =>
          expect(
            screen.queryByRole("button", { name: "Save" }),
          ).not.toBeInTheDocument(),
        );
      });

      it("says the changes saved but the card was not moved on a failure, and stays open", async () => {
        stubSaveSequence(
          { status: 200, body: { id: "card-1" } },
          { status: 404, body: { error: "Column not found" } },
        );

        renderBoard();
        await saveInDoneColumn();

        await waitFor(() =>
          expect(toastError).toHaveBeenCalledWith(
            expect.stringContaining("Column not found"),
          ),
        );
        expect(toastError.mock.calls[0][0]).toContain("saved");
        expect(mutateBoard).toHaveBeenCalled();
        expect(
          screen.getByRole("button", { name: "Save" }),
        ).toBeInTheDocument();
      });
    });
  });
});

describe("KanbanBoard card comment delete", () => {
  beforeEach(() => {
    toastError.mockReset();
    window.matchMedia = vi.fn((query: string) => ({
      matches: query.includes("pointer: fine"),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn().mockReturnValue(false);
    Element.prototype.releasePointerCapture = vi.fn();
    Element.prototype.setPointerCapture = vi.fn();
    boardState = makeBoardState([makeColumn({ id: "col-1" }, [makeCard()])]);
    cardComments = [makeComment()];
  });

  async function openCommentDeleteConfirm() {
    fireEvent.click(screen.getByText("A card"));
    fireEvent.click(
      await screen.findByRole("button", { name: /^Delete comment by Bob/ }),
    );
    return screen.findByRole("dialog", { name: "Delete comment" });
  }

  it("sends the delete and closes the confirm dialog on success", async () => {
    const fetchMock = stubAcceptedSave();

    renderBoard();
    const confirm = await openCommentDeleteConfirm();
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "http://test/organizations/org1/workspaces/ws1/boards/board-1/cards/card-1/comments/cm1",
        expect.objectContaining({ method: "DELETE" }),
      ),
    );
    await waitFor(() => expect(mutateCardComments).toHaveBeenCalledOnce());
    expect(
      screen.queryByRole("dialog", { name: "Delete comment" }),
    ).not.toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("shows a refusal inline and keeps the comment in the thread", async () => {
    stubRejectedSave("Comment already deleted", 409);

    renderBoard();
    const confirm = await openCommentDeleteConfirm();
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));

    expect(
      await within(confirm).findByText("Comment already deleted"),
    ).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
    expect(mutateCardComments).not.toHaveBeenCalled();
    expect(screen.getByText("First comment")).toBeInTheDocument();
  });
});

describe("KanbanBoard open card", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/org1/workspace/ws1/boards/board-1");
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    boardState = makeBoardState([makeColumn({ id: "col-1" }, [makeCard()])]);
  });

  const dialog = () => screen.queryByRole("dialog");

  it("names the open card in the URL, and clears it on close", async () => {
    renderBoard();

    fireEvent.click(screen.getByText("A card"));

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get("cardId")).toBe(
      "card-1",
    );

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    expect(window.location.search).toBe("");
  });

  it("tells a screen reader how the keyboard moves and opens a card", () => {
    renderBoard();

    const card = screen.getByRole("button", { name: /A card/ });
    expect(card).toHaveAttribute("aria-describedby");
    expect(screen.getByText(/press space to pick it up/i)).toHaveTextContent(
      /press enter to open it/i,
    );
  });

  it("opens a card on Enter", async () => {
    renderBoard();

    fireEvent.keyDown(screen.getByRole("button", { name: /A card/ }), {
      key: "Enter",
    });

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("opens the card a ?cardId link names", async () => {
    window.history.replaceState(null, "", "?cardId=card-1");
    renderBoard();

    const open = await screen.findByRole("dialog");
    expect(within(open).getByText("A card")).toBeInTheDocument();
  });

  it("drops a ?cardId naming a card the board doesn't have", async () => {
    window.history.replaceState(null, "", "?cardId=gone");
    renderBoard();

    await waitFor(() => expect(window.location.search).toBe(""));
    expect(dialog()).not.toBeInTheDocument();
  });

  it("shows the open card as the latest poll has it", async () => {
    const { rerender } = renderBoard();
    fireEvent.click(screen.getByText("A card"));
    await screen.findByRole("dialog");

    boardState = makeBoardState([
      makeColumn({ id: "col-1" }, [
        makeCard({ title: "Renamed", updatedAt: new Date("2026-01-02") }),
      ]),
    ]);
    rerender(<KanbanBoard boardId="board-1" orgId="org1" workspaceId="ws1" />);

    expect(
      within(screen.getByRole("dialog")).getByText("Renamed"),
    ).toBeInTheDocument();
  });
});

describe("KanbanBoard double submit", () => {
  beforeEach(() => {
    toastError.mockReset();
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn().mockReturnValue(false);
    Element.prototype.releasePointerCapture = vi.fn();
    Element.prototype.setPointerCapture = vi.fn();
    boardState = makeBoardState([makeColumn({ id: "col-1" }, [makeCard()])]);
  });

  const SUBMITS: {
    name: string;
    emptyColumn?: boolean;
    open: () => Promise<HTMLElement>;
    pendingLabel: string;
  }[] = [
    {
      name: "column create",
      open: async () => {
        fireEvent.click(screen.getByRole("button", { name: /add column/i }));
        fireEvent.change(screen.getByPlaceholderText("Enter column name"), {
          target: { value: "In Review" },
        });
        return screen.getByRole("button", { name: "Add column" });
      },
      pendingLabel: "Adding...",
    },
    {
      name: "card create",
      open: async () => {
        fireEvent.click(screen.getByRole("button", { name: /add card/i }));
        fireEvent.change(screen.getByPlaceholderText("Enter card title"), {
          target: { value: "New task" },
        });
        return screen.getByRole("button", { name: "Add card" });
      },
      pendingLabel: "Adding...",
    },
    {
      name: "column edit",
      open: async () => {
        await openColumnMenuItem("To Do", "Edit");
        fireEvent.change(
          await screen.findByPlaceholderText("Enter column name"),
          { target: { value: "Doing" } },
        );
        return screen.getByRole("button", { name: "Save" });
      },
      pendingLabel: "Saving...",
    },
    {
      name: "column delete",
      emptyColumn: true,
      open: async () => {
        await openColumnMenuItem("To Do", "Delete");
        return screen.findByRole("button", { name: "Delete" });
      },
      pendingLabel: "Deleting...",
    },
    {
      name: "card save",
      open: async () => {
        fireEvent.click(screen.getByText("A card"));
        return screen.findByRole("button", { name: "Save" });
      },
      pendingLabel: "Saving...",
    },
    {
      name: "card delete",
      open: async () => {
        fireEvent.click(screen.getByText("A card"));
        fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
        const confirm = await screen.findByRole("dialog", {
          name: "Delete card",
        });
        return within(confirm).getByRole("button", { name: "Delete" });
      },
      pendingLabel: "Deleting...",
    },
  ];

  it.each(SUBMITS)(
    "sends one $name request for a double click, disabled and labelled while pending",
    async ({ open, pendingLabel, emptyColumn }) => {
      const { fetchMock, resolve } = stubPendingSave({ id: "x" });
      if (emptyColumn) boardState = makeBoardState([makeColumn()]);

      renderBoard();
      const submit = await open();
      fireEvent.click(submit);
      fireEvent.click(submit);

      await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
      expect(submit).toBeDisabled();
      expect(submit).toHaveTextContent(pendingLabel);

      await act(async () => resolve());
      expect(fetchMock).toHaveBeenCalledOnce();
    },
  );
});

describe("KanbanBoard load states", () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    boardState = makeBoardState([makeColumn()]);
  });

  afterEach(() => {
    boardLoaded = true;
    boardError = undefined;
  });

  it("shows the placeholder until the board has loaded", () => {
    boardLoaded = false;
    renderBoard();

    expect(
      screen.getByRole("status", { name: "Loading board" }),
    ).toBeInTheDocument();
  });

  it("reports a failed board read with a retry and a way back", () => {
    boardLoaded = false;
    boardError = Object.assign(new Error("boom"), { status: 500 });
    renderBoard();

    expect(screen.getByText("Couldn't load board")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mutateBoard).toHaveBeenCalled();

    expect(
      screen.getByRole("link", { name: "Back to Boards" }),
    ).toHaveAttribute("href", "/org1/workspace/ws1/boards");
  });

  it("names a deleted board and offers no pointless retry", () => {
    boardLoaded = false;
    boardError = Object.assign(new Error("gone"), { status: 404 });
    renderBoard();

    expect(screen.getByText("Not found")).toBeInTheDocument();
    expect(screen.getByText(/no longer exists/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Retry" }),
    ).not.toBeInTheDocument();
  });

  it("keeps a loaded board on screen when a background poll fails", () => {
    boardError = new Error("boom");
    renderBoard();

    expect(
      screen.getByRole("heading", { name: "Test Board" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load board")).not.toBeInTheDocument();
  });

  it("revalidates when the page is restored from the back/forward cache", () => {
    renderBoard();

    firePageShow(true);

    expect(mutateBoard).toHaveBeenCalledOnce();
  });

  it("does not revalidate on an ordinary page load", () => {
    renderBoard();

    firePageShow(false);

    expect(mutateBoard).not.toHaveBeenCalled();
  });
});
