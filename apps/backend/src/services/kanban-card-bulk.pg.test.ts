import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import pg from "pg";
import {
  createScratchPostgres,
  type ScratchPostgres,
} from "../db/postgres.test-fixtures.ts";

// why: test-setup installs the fake db; this test needs the real pool
vi.unmock("../index.ts");
vi.unmock("../auth.ts");
vi.mock("./event-dispatch.ts", () => ({ dispatchEvent: vi.fn() }));
vi.mock("./kanban-card-history.ts", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("./kanban-card-history.ts")>();
  return { ...original, recordCardHistory: vi.fn(original.recordCardHistory) };
});

type CardService = typeof import("./kanban-card.ts");
type HistoryService = typeof import("./kanban-card-history.ts");
type EventService = typeof import("./event-dispatch.ts");
type BackendModule = typeof import("../index.ts");

let scratch: ScratchPostgres;
let pool: BackendModule["pool"];
let db: BackendModule["db"];
let holder: pg.Client;
let watcher: pg.Client;
let bulkUpdateCards: CardService["bulkUpdateCards"];
let recordCardHistory: HistoryService["recordCardHistory"];
let dispatchEvent: EventService["dispatchEvent"];
let ready = false;

const ctx = { orgId: "org-1", workspaceId: "ws-1", actor: { userId: "u-1" } };

beforeAll(async () => {
  scratch = await createScratchPostgres("kanban_card_bulk");
  process.env.DATABASE_URL = scratch.url;
  ({ bulkUpdateCards } = await import("./kanban-card.ts"));
  ({ recordCardHistory } = await import("./kanban-card-history.ts"));
  ({ dispatchEvent } = await import("./event-dispatch.ts"));
  ({ pool, db } = await import("../index.ts"));
  holder = new pg.Client({ connectionString: scratch.url });
  watcher = new pg.Client({ connectionString: scratch.url });
  await holder.connect();
  await watcher.connect();
  ready = true;
});

afterAll(async () => {
  // why: a beforeAll that failed leaves these unset, and its error is the one to report
  if (!ready) return;
  await pool.end();
  await holder.end();
  await watcher.end();
  await scratch.drop();
});

beforeEach(async () => {
  vi.mocked(recordCardHistory).mockClear();
  vi.mocked(dispatchEvent).mockClear();
  await holder.query(`
    DELETE FROM "organization";
    DELETE FROM "user";
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u-1', 'Ada', 'ada@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u-1', 'Support');
    INSERT INTO "kanban_board" ("id", "workspace_id", "name", "labels")
      VALUES ('board-1', 'ws-1', 'Work', '[
        {"id": "lbl-w", "name": "W", "color": "#ef4444"},
        {"id": "lbl-x", "name": "X", "color": "#f97316"},
        {"id": "lbl-y", "name": "Y", "color": "#f59e0b"}
      ]');
    INSERT INTO "kanban_column" ("id", "board_id", "name", "position")
      VALUES ('col-1', 'board-1', 'Doing', 1);
    INSERT INTO "kanban_card" ("id", "column_id", "title", "position", "label_ids") VALUES
      ('card-1', 'col-1', 'Task', 1, '["lbl-w"]'),
      ('card-a', 'col-1', 'A', 2, '[]'),
      ('card-b', 'col-1', 'B', 3, '[]');
  `);
});

const labelsOf = async (cardId: string) =>
  (
    await watcher.query<{ label_ids: string[] }>(
      `SELECT "label_ids" FROM "kanban_card" WHERE "id" = $1`,
      [cardId],
    )
  ).rows[0]?.label_ids.toSorted();

const previousLabels = () =>
  vi
    .mocked(recordCardHistory)
    .mock.calls.map(([, , args]) => args.previous.labelIds.toSorted())
    .toSorted((a, b) => a.join().localeCompare(b.join()));

// why: every batch must be blocked on the held row locks before they are released, so the race happens on every run
const whileCardsLocked = async (
  cardIds: string[],
  acts: (() => Promise<unknown>)[],
) => {
  await holder.query("BEGIN");
  await holder.query(
    `SELECT "id" FROM "kanban_card" WHERE "id" = ANY($1) FOR UPDATE`,
    [cardIds],
  );
  try {
    const calls = Promise.all(acts.map((act) => act()));
    calls.catch(() => {});
    const deadline = Date.now() + 30_000;
    for (;;) {
      const { rows: waiting } = await watcher.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM pg_stat_activity
           WHERE datname = current_database()
             AND cardinality(pg_blocking_pids(pid)) > 0`,
      );
      if (waiting[0].count >= acts.length) break;
      if (Date.now() > deadline) {
        throw new Error("The batches never blocked on the card row locks");
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await holder.query("COMMIT");
    await calls;
  } finally {
    await holder.query("ROLLBACK");
  }
};

describe("bulkUpdateCards under concurrent writes", () => {
  it("keeps both labels from two parallel adds", async () => {
    await whileCardsLocked(
      ["card-1"],
      ["lbl-x", "lbl-y"].map(
        (label) => () =>
          bulkUpdateCards(db, ctx, {
            cardIds: ["card-1"],
            addLabelIds: [label],
          }),
      ),
    );

    expect(await labelsOf("card-1")).toEqual(["lbl-w", "lbl-x", "lbl-y"]);
  });

  it("applies a parallel add and remove", async () => {
    await whileCardsLocked(
      ["card-1"],
      [
        () =>
          bulkUpdateCards(db, ctx, {
            cardIds: ["card-1"],
            removeLabelIds: ["lbl-w"],
          }),
        () =>
          bulkUpdateCards(db, ctx, {
            cardIds: ["card-1"],
            addLabelIds: ["lbl-x"],
          }),
      ],
    );

    expect(await labelsOf("card-1")).toEqual(["lbl-x"]);
  });

  it("records each batch's own previous labels", async () => {
    await whileCardsLocked(
      ["card-1"],
      ["lbl-x", "lbl-y"].map(
        (label) => () =>
          bulkUpdateCards(db, ctx, {
            cardIds: ["card-1"],
            addLabelIds: [label],
          }),
      ),
    );

    const candidates = [
      [["lbl-w"], ["lbl-w", "lbl-x"]],
      [["lbl-w"], ["lbl-w", "lbl-y"]],
    ];
    expect(candidates).toContainEqual(previousLabels());
  });

  it("finishes two batches that list the same cards in opposite orders", async () => {
    await whileCardsLocked(
      ["card-a", "card-b"],
      [
        () =>
          bulkUpdateCards(db, ctx, {
            cardIds: ["card-a", "card-b"],
            addLabelIds: ["lbl-x"],
          }),
        () =>
          bulkUpdateCards(db, ctx, {
            cardIds: ["card-b", "card-a"],
            addLabelIds: ["lbl-y"],
          }),
      ],
    );

    expect(await labelsOf("card-a")).toEqual(["lbl-x", "lbl-y"]);
    expect(await labelsOf("card-b")).toEqual(["lbl-x", "lbl-y"]);
  });

  it("reports one move when two batches move a card to the same column", async () => {
    await holder.query(`
      INSERT INTO "kanban_column" ("id", "board_id", "name", "position")
        VALUES ('col-2', 'board-1', 'Done', 2);
    `);

    await whileCardsLocked(
      ["card-1"],
      [1, 2].map(
        () => () =>
          bulkUpdateCards(db, ctx, { cardIds: ["card-1"], columnId: "col-2" }),
      ),
    );

    const moves = vi
      .mocked(dispatchEvent)
      .mock.calls.filter(([, , payload]) => payload.event === "card.moved");
    expect(moves).toEqual([
      [
        "org-1",
        "ws-1",
        expect.objectContaining({
          data: expect.objectContaining({
            id: "card-1",
            previousColumnId: "col-1",
          }),
        }),
      ],
    ]);
  });
});
