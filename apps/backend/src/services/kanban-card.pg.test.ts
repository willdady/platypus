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
type EventDispatch = typeof import("./event-dispatch.ts");
type Errors = typeof import("../errors.ts");
type BackendModule = typeof import("../index.ts");

let scratch: ScratchPostgres;
let pool: BackendModule["pool"];
let db: BackendModule["db"];
let holder: pg.Client;
let watcher: pg.Client;
let updateCard: CardService["updateCard"];
let recordCardHistory: HistoryService["recordCardHistory"];
let dispatchEvent: EventDispatch["dispatchEvent"];
let NotFoundError: Errors["NotFoundError"];
let ready = false;

const ctx = { orgId: "org-1", workspaceId: "ws-1", actor: { userId: "u-1" } };

beforeAll(async () => {
  scratch = await createScratchPostgres("kanban_card");
  process.env.DATABASE_URL = scratch.url;
  ({ updateCard } = await import("./kanban-card.ts"));
  ({ recordCardHistory } = await import("./kanban-card-history.ts"));
  ({ dispatchEvent } = await import("./event-dispatch.ts"));
  ({ NotFoundError } = await import("../errors.ts"));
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
    INSERT INTO "kanban_board" ("id", "workspace_id", "name")
      VALUES ('board-1', 'ws-1', 'Work');
    INSERT INTO "kanban_column" ("id", "board_id", "name", "position")
      VALUES ('col-1', 'board-1', 'Doing', 1);
    INSERT INTO "kanban_card" ("id", "column_id", "title", "body", "position")
      VALUES ('card-1', 'col-1', 'Task', 'A', 1);
  `);
});

const bodyOf = async () =>
  (
    await watcher.query<{ body: string }>(
      `SELECT "body" FROM "kanban_card" WHERE "id" = 'card-1'`,
    )
  ).rows[0].body;

const historyCount = async () =>
  (
    await watcher.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM "kanban_card_history"
         WHERE "card_id" = 'card-1' AND "kind" = 'updated'`,
    )
  ).rows[0].count;

const previousBodies = () =>
  vi
    .mocked(recordCardHistory)
    .mock.calls.map(([, , args]) => args.previous.body)
    .sort();

// why: both updates must be blocked on the held row lock (the second queues behind the first) before it is released, so the race always happens
const whileCardLocked = async (
  acts: (() => Promise<unknown>)[],
  beforeRelease?: () => Promise<unknown>,
) => {
  await holder.query("BEGIN");
  await holder.query(
    `SELECT "id" FROM "kanban_card" WHERE "id" = 'card-1' FOR UPDATE`,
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
        throw new Error("The updates never blocked on the card row lock");
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await beforeRelease?.();
    await holder.query("COMMIT");
    await calls;
  } finally {
    await holder.query("ROLLBACK");
  }
};

describe("updateCard under concurrent writes", () => {
  it("keeps both appends from two parallel bodyDiff updates", async () => {
    await whileCardLocked([
      () =>
        updateCard(db, ctx, "card-1", {
          bodyDiff: { mode: "append", content: "x" },
        }),
      () =>
        updateCard(db, ctx, "card-1", {
          bodyDiff: { mode: "append", content: "y" },
        }),
    ]);

    expect(["Axy", "Ayx"]).toContain(await bodyOf());
    expect(await historyCount()).toBe(2);
  });

  it("records each update's own previous body", async () => {
    await whileCardLocked([
      () =>
        updateCard(db, ctx, "card-1", {
          bodyDiff: { mode: "append", content: "x" },
        }),
      () =>
        updateCard(db, ctx, "card-1", {
          bodyDiff: { mode: "append", content: "y" },
        }),
    ]);

    const final = await bodyOf();
    const first = final === "Axy" ? "Ax" : "Ay";
    expect(previousBodies()).toEqual(["A", first].sort());
  });

  it("replaces a plain body and records one history entry with the old body", async () => {
    await updateCard(db, ctx, "card-1", { body: "B" });

    expect(await bodyOf()).toBe("B");
    expect(await historyCount()).toBe(1);
    expect(previousBodies()).toEqual(["A"]);
  });

  it("throws NotFoundError and writes nothing when the card is deleted before the lock", async () => {
    const update = whileCardLocked(
      [
        () =>
          updateCard(db, ctx, "card-1", {
            bodyDiff: { mode: "append", content: "x" },
          }),
      ],
      () => holder.query(`DELETE FROM "kanban_card" WHERE "id" = 'card-1'`),
    );

    await expect(update).rejects.toBeInstanceOf(NotFoundError);
    await expect(update).rejects.toThrow("Card not found");
    // why: history rows cascade with the card, so the spies are what prove nothing was written
    expect(recordCardHistory).not.toHaveBeenCalled();
    expect(dispatchEvent).not.toHaveBeenCalled();
    expect(await historyCount()).toBe(0);
  });
});
