import { describe, it, expect, vi, beforeEach } from "vitest";
import { resetMockDb, seedDb, type FakeDb, type Row } from "../test-utils.ts";

vi.mock("./event-dispatch.ts", () => ({
  dispatchEvent: vi.fn(),
}));

import type { db } from "../index.ts";
import { NotFoundError, ValidationError } from "../errors.ts";
import { dispatchEvent } from "./event-dispatch.ts";
import { bulkUpdateCards, deleteCards } from "./kanban-card.ts";
import { requireCard, type KanbanContext } from "./kanban-shared.ts";

type Database = typeof db;

const ctx: KanbanContext = {
  orgId: "org-1",
  workspaceId: "ws-1",
  actor: { agentId: "agent-1" },
};

const card = (id: string, columnId: string, extra: Row = {}): Row => ({
  id,
  columnId,
  title: id,
  body: null,
  position: 1,
  labelIds: [],
  assignees: [],
  priority: null,
  dueDate: null,
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
  ...extra,
});

const seed = () => {
  const fake = seedDb({
    kanban_board: [
      {
        id: "board-a",
        workspaceId: "ws-1",
        labels: [
          { id: "lbl-1", name: "One", color: "#000" },
          { id: "lbl-2", name: "Two", color: "#111" },
        ],
      },
      { id: "board-b", workspaceId: "ws-2", labels: [] },
    ],
    kanban_column: [
      { id: "col-a1", boardId: "board-a", name: "To Do", position: 1 },
      { id: "col-a2", boardId: "board-a", name: "Done", position: 2 },
      { id: "col-b", boardId: "board-b", name: "To Do", position: 1 },
    ],
    kanban_card: [
      card("card-1", "col-a1", { labelIds: ["lbl-1"] }),
      card("card-2", "col-a1", { labelIds: ["lbl-2", "lbl-stale"] }),
      card("card-theirs", "col-b", { labelIds: ["lbl-x"] }),
    ],
  });
  return { fake, database: fake.handle as Database };
};

const cardIn = (fake: FakeDb, id: string) =>
  fake.tables.kanban_card.find((row) => row.id === id);

describe("kanban module — batch Card writes", () => {
  beforeEach(() => {
    resetMockDb();
    vi.mocked(dispatchEvent).mockClear();
  });

  describe("requireCard", () => {
    it("returns this Workspace's card with the board it sits on", async () => {
      const { database } = seed();
      await expect(requireCard(database, ctx, "card-1")).resolves.toEqual({
        id: "card-1",
        columnId: "col-a1",
        boardId: "board-a",
      });
    });

    it.each([
      ["another Workspace's card", ctx, "card-theirs"],
      [
        "a card on another board than the one scoped to",
        { ...ctx, boardId: "board-z" },
        "card-1",
      ],
      ["a missing card", ctx, "gone"],
    ])("rejects %s", async (_label, scope, id) => {
      const { database } = seed();
      await expect(requireCard(database, scope, id)).rejects.toThrow(
        new NotFoundError("Card not found"),
      );
    });
  });

  describe("deleteCards", () => {
    it("deletes every named card in this Workspace, announcing each in input order", async () => {
      const { fake, database } = seed();

      await deleteCards(database, ctx, ["card-2", "card-1"]);

      expect(fake.tables.kanban_card.map((row) => row.id)).toEqual([
        "card-theirs",
      ]);
      expect(
        fake.queries.filter(
          (query) => query.kind === "select" && query.table === "kanban_card",
        ),
      ).toHaveLength(1);
      expect(
        vi.mocked(dispatchEvent).mock.calls.map(([, , , payload]) => payload),
      ).toEqual([
        {
          event: "card.deleted",
          data: {
            cardId: "card-2",
            boardId: "board-a",
            columnId: "col-a1",
          },
        },
        {
          event: "card.deleted",
          data: {
            cardId: "card-1",
            boardId: "board-a",
            columnId: "col-a1",
          },
        },
      ]);
    });

    it("deletes a repeated id once and announces it once", async () => {
      const { fake, database } = seed();

      const deleted = await deleteCards(database, ctx, [
        "card-2",
        "card-1",
        "card-2",
      ]);

      expect(deleted.map((card) => card.id)).toEqual(["card-2", "card-1"]);
      expect(fake.tables.kanban_card.map((row) => row.id)).toEqual([
        "card-theirs",
      ]);
      expect(
        vi
          .mocked(dispatchEvent)
          .mock.calls.map(([, , , payload]) => payload.data),
      ).toEqual([
        { cardId: "card-2", boardId: "board-a", columnId: "col-a1" },
        { cardId: "card-1", boardId: "board-a", columnId: "col-a1" },
      ]);
    });

    it("deletes none of a batch that names another Workspace's card, naming it", async () => {
      const { fake, database } = seed();

      await expect(
        deleteCards(database, ctx, ["card-1", "card-theirs"]),
      ).rejects.toThrow(new NotFoundError("Card not found: card-theirs"));

      expect(fake.tables.kanban_card).toHaveLength(3);
      expect(dispatchEvent).not.toHaveBeenCalled();
    });

    it("names the first unknown id in input order when several are missing", async () => {
      const { fake, database } = seed();

      await expect(
        deleteCards(database, ctx, ["card-1", "missing-first", "card-theirs"]),
      ).rejects.toThrow(new NotFoundError("Card not found: missing-first"));

      expect(fake.tables.kanban_card).toHaveLength(3);
      expect(dispatchEvent).not.toHaveBeenCalled();
    });
  });

  describe("bulkUpdateCards", () => {
    it("reports another Workspace's card per card and leaves it untouched", async () => {
      const { fake, database } = seed();

      const outcomes = await bulkUpdateCards(database, ctx, {
        cardIds: ["card-theirs", "card-1"],
        priority: "high",
      });

      expect(outcomes).toEqual([
        { cardId: "card-theirs", success: false, error: "Card not found" },
        { cardId: "card-1", success: true },
      ]);
      expect(cardIn(fake, "card-1")?.priority).toBe("high");
      expect(cardIn(fake, "card-theirs")?.priority).toBeNull();
    });

    it("writes nothing when no named card is in this Workspace", async () => {
      const { fake, database } = seed();
      const before = structuredClone(fake.tables);

      const outcomes = await bulkUpdateCards(database, ctx, {
        cardIds: ["card-theirs", "gone"],
        priority: "high",
      });

      expect(outcomes.map((o) => o.success)).toEqual([false, false]);
      expect(fake.tables).toEqual(before);
      expect(dispatchEvent).not.toHaveBeenCalled();
    });

    it("finds all its cards in one query, keeping results for repeated and unknown ids", async () => {
      const { fake, database } = seed();

      const outcomes = await bulkUpdateCards(database, ctx, {
        cardIds: ["card-2", "gone", "card-1", "card-2", "card-theirs"],
        priority: "high",
      });

      expect(outcomes).toEqual([
        { cardId: "card-2", success: true },
        { cardId: "gone", success: false, error: "Card not found" },
        { cardId: "card-1", success: true },
        { cardId: "card-2", success: true },
        { cardId: "card-theirs", success: false, error: "Card not found" },
      ]);
      expect(
        fake.queries.filter(
          (query) =>
            query.kind === "select" &&
            query.table === "kanban_card" &&
            !query.lock,
        ),
      ).toHaveLength(1);
      expect(cardIn(fake, "card-1")?.priority).toBe("high");
      expect(cardIn(fake, "card-2")?.priority).toBe("high");
      expect(cardIn(fake, "card-theirs")?.priority).toBeNull();
    });

    it("refuses the whole batch when the target column is in another Workspace", async () => {
      const { fake, database } = seed();
      const before = structuredClone(fake.tables);

      await expect(
        bulkUpdateCards(database, ctx, {
          cardIds: ["card-1"],
          columnId: "col-b",
        }),
      ).rejects.toThrow(new NotFoundError("Column not found"));
      expect(fake.tables).toEqual(before);
    });

    it("appends moved cards to the target column in the order given", async () => {
      const { fake, database } = seed();
      cardIn(fake, "card-1")!.columnId = "col-a2";
      cardIn(fake, "card-1")!.position = 5;

      await bulkUpdateCards(database, ctx, {
        cardIds: ["card-2", "card-1"],
        columnId: "col-a2",
      });

      expect(cardIn(fake, "card-2")).toMatchObject({
        columnId: "col-a2",
        position: 6,
      });
      expect(cardIn(fake, "card-1")).toMatchObject({ position: 7 });
    });

    it("adds and removes labels on top of each card's own", async () => {
      const { fake, database } = seed();

      await bulkUpdateCards(database, ctx, {
        cardIds: ["card-1", "card-2"],
        addLabelIds: ["lbl-2"],
        removeLabelIds: ["lbl-1"],
      });

      expect(cardIn(fake, "card-1")?.labelIds).toEqual(["lbl-2"]);
      expect(cardIn(fake, "card-2")?.labelIds).toEqual(["lbl-2"]);
    });

    it("removes labels idempotently, including ids the board no longer has", async () => {
      const { fake, database } = seed();

      await bulkUpdateCards(database, ctx, {
        cardIds: ["card-2"],
        removeLabelIds: ["lbl-ghost", "lbl-stale"],
      });

      expect(cardIn(fake, "card-2")?.labelIds).toEqual(["lbl-2"]);
    });

    it("refuses the whole batch when an added label is unknown, writing nothing", async () => {
      const { fake, database } = seed();
      const before = structuredClone(fake.tables);

      await expect(
        bulkUpdateCards(database, ctx, {
          cardIds: ["card-1", "card-2"],
          addLabelIds: ["lbl-2", "lbl-unknown"],
        }),
      ).rejects.toThrow(ValidationError);

      expect(fake.tables).toEqual(before);
      expect(dispatchEvent).not.toHaveBeenCalled();
    });

    it("refuses a full replacement that names an unknown label", async () => {
      const { fake, database } = seed();

      await expect(
        bulkUpdateCards(database, ctx, {
          cardIds: ["card-1"],
          labelIds: ["lbl-2", "lbl-ghost"],
        }),
      ).rejects.toThrow(ValidationError);

      expect(cardIn(fake, "card-1")?.labelIds).toEqual(["lbl-1"]);
    });

    it("replaces labels outright when given a full set", async () => {
      const { fake, database } = seed();

      await bulkUpdateCards(database, ctx, {
        cardIds: ["card-1"],
        labelIds: ["lbl-2", "lbl-1"],
      });

      expect(cardIn(fake, "card-1")?.labelIds).toEqual(["lbl-2", "lbl-1"]);
    });
  });
});
