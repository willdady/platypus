import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import {
  createScratchPostgres,
  type ScratchPostgres,
} from "../db/postgres.test-fixtures.ts";
import { kanbanCard } from "../db/schema.ts";
import { dispatchEvent } from "./event-dispatch.ts";
import { getCard, updateCard } from "./kanban-card.ts";
import { listCardHistory, recordCardHistory } from "./kanban-card-history.ts";
import type { Database } from "./kanban-shared.ts";

vi.mock("./event-dispatch.ts", () => ({ dispatchEvent: vi.fn() }));
vi.mock("./kanban-card-history.ts", { spy: true });

let scratch: ScratchPostgres | undefined;
let pool: pg.Pool;
let database: Database;

const ctx = {
  orgId: "org-1",
  workspaceId: "ws-1",
  actor: { userId: "u1" },
};
const cardId = "card-1";

beforeAll(async () => {
  scratch = await createScratchPostgres("kanban_card");
  pool = new pg.Pool({ connectionString: scratch.url });
  database = drizzle(pool);
});

afterAll(async () => {
  if (!scratch) return;
  await pool.end();
  await scratch.drop();
});

beforeEach(async () => {
  vi.mocked(dispatchEvent).mockClear();
  vi.mocked(recordCardHistory).mockClear();
  await pool.query(`
    DELETE FROM "organization";
    DELETE FROM "user";
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "kanban_board" ("id", "workspace_id", "name")
      VALUES ('board-1', 'ws-1', 'Work');
    INSERT INTO "kanban_column" ("id", "board_id", "name", "position")
      VALUES ('col-1', 'board-1', 'Doing', 1);
    INSERT INTO "kanban_card" ("id", "column_id", "title", "body", "position")
      VALUES ('card-1', 'col-1', 'Concurrent edits', 'A', 1);
  `);
});

describe("updateCard against Postgres", () => {
  it("applies concurrent appends in sequence and records each edit", async () => {
    let edits: Promise<unknown> | undefined;
    try {
      await database.transaction(async (tx) => {
        await tx
          .select({ id: kanbanCard.id })
          .from(kanbanCard)
          .where(eq(kanbanCard.id, cardId))
          .for("update");

        edits = Promise.all(
          ["+x", "+y"].map((content) =>
            updateCard(database, ctx, cardId, {
              bodyDiff: { mode: "append", content },
            }),
          ),
        );
        void edits.catch(() => {});

        // why: with the stale read, both writers reach UPDATE before the lock is released
        await vi.waitFor(async () => {
          const { rows } = await pool.query<{ count: number }>(`
            SELECT count(*)::int AS count FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
              AND query LIKE '%"kanban_card"%'
          `);
          expect(rows[0].count).toBe(2);
        }, 5_000);
      });
    } finally {
      await edits;
    }

    const { card } = await getCard(database, ctx, cardId);
    expect(["A+x+y", "A+y+x"]).toContain(card.body);

    const historyWrites = vi
      .mocked(recordCardHistory)
      .mock.calls.map(([, , input]) => [input.previous.body, input.next.body]);
    const firstBody = card.body?.slice(0, -2);
    expect(historyWrites).toEqual([
      ["A", firstBody],
      [firstBody, card.body],
    ]);
    expect(await listCardHistory(database, ctx, cardId)).toMatchObject([
      { kind: "updated", changes: [{ field: "body" }] },
      { kind: "updated", changes: [{ field: "body" }] },
    ]);
    const events = vi.mocked(dispatchEvent).mock.calls;
    expect(events).toHaveLength(2);
    for (const body of [firstBody, card.body]) {
      expect(
        events.find(
          ([, , , payload]) =>
            payload.event === "card.updated" && payload.data.body === body,
        ),
      ).toMatchObject([
        expect.anything(),
        ctx.orgId,
        ctx.workspaceId,
        {
          event: "card.updated",
          data: { id: cardId, changedFields: ["body"] },
        },
      ]);
    }
  });

  it("replaces or clears the body when no diff is supplied", async () => {
    const replacement = await updateCard(database, ctx, cardId, {
      body: "Replacement",
    });
    expect(replacement.card.body).toBe("Replacement");

    const cleared = await updateCard(database, ctx, cardId, { body: null });
    expect(cleared.card.body).toBeNull();
    expect((await getCard(database, ctx, cardId)).card.body).toBeNull();
  });
});
