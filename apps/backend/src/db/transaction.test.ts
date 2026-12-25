import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { pgTable, text } from "drizzle-orm/pg-core";
import { mockLogger } from "../test-setup.ts";
import {
  afterCommit,
  transactionWithFollowUp,
  withSavepoint,
  type Database,
} from "./transaction.ts";

const probe = pgTable("probe", { id: text("id").primaryKey() });

let pg: PGlite;
let holder: ReturnType<typeof drizzle>;

const db = () => holder as unknown as Database;

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`CREATE TABLE "probe" ("id" text primary key)`);
  holder = drizzle(pg);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  await pg.exec(`DELETE FROM "probe"`);
});

describe("transactionWithFollowUp", () => {
  it("runs queued work only after the outermost commit and sees its writes", async () => {
    const events: string[] = [];

    await transactionWithFollowUp(db(), async (tx) => {
      await tx.insert(probe).values({ id: "row-1" });
      afterCommit(tx, async () => {
        events.push("follow-up");
        const rows = await db().select().from(probe);
        expect(rows.map(({ id }) => id)).toEqual(["row-1"]);
      });
      events.push("inside");
      expect(events).toEqual(["inside"]);
    });

    expect(events).toEqual(["inside", "follow-up"]);
  });

  it("joins a nested follow-up transaction without flushing it", async () => {
    const events: string[] = [];

    await transactionWithFollowUp(db(), (tx) => {
      afterCommit(tx, () => {
        events.push("outer");
      });
      return transactionWithFollowUp(tx, (inner) => {
        afterCommit(inner, () => {
          events.push("inner");
        });
        expect(events).toEqual([]);
        return Promise.resolve();
      }).then(() => {
        expect(events).toEqual([]);
      });
    });

    expect(events).toEqual(["outer", "inner"]);
  });

  it("runs async follow-up work in order and awaits it before returning", async () => {
    const events: string[] = [];

    const result = await transactionWithFollowUp(db(), (tx) => {
      afterCommit(tx, () => {
        events.push("first");
      });
      afterCommit(tx, async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        events.push("second");
      });
      afterCommit(tx, async () => {
        await Promise.resolve();
        events.push("third");
      });
      return Promise.resolve("done");
    });

    expect(result).toBe("done");
    expect(events).toEqual(["first", "second", "third"]);
  });

  it("discards queued work when the transaction rolls back", async () => {
    const events: string[] = [];

    await expect(
      transactionWithFollowUp(db(), async (tx) => {
        await tx.insert(probe).values({ id: "row-2" });
        afterCommit(tx, () => {
          events.push("discarded");
        });
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");

    expect(events).toEqual([]);
    expect(await db().select().from(probe)).toEqual([]);
  });

  it("discards only the queued work inside a rolled-back savepoint", async () => {
    const events: string[] = [];

    await transactionWithFollowUp(db(), async (tx) => {
      afterCommit(tx, () => {
        events.push("before");
      });
      const rolledBack = await withSavepoint(tx, () => {
        afterCommit(tx, () => {
          events.push("discarded");
        });
        return Promise.reject(new Error("savepoint failed"));
      });
      expect(rolledBack.ok).toBe(false);

      const kept = await withSavepoint(tx, () => {
        afterCommit(tx, () => {
          events.push("kept");
        });
        return Promise.resolve();
      });
      expect(kept.ok).toBe(true);

      afterCommit(tx, () => {
        events.push("after");
      });
    });

    expect(events).toEqual(["before", "kept", "after"]);
  });

  it("logs a failing follow-up without failing the caller or stopping the rest", async () => {
    const events: string[] = [];

    const result = await transactionWithFollowUp(db(), (tx) => {
      afterCommit(tx, () => {
        events.push("one");
      });
      afterCommit(tx, () => {
        throw new Error("sync follow-up failed");
      });
      afterCommit(tx, () =>
        Promise.reject(new Error("async follow-up failed")),
      );
      afterCommit(tx, () => {
        events.push("last");
      });
      return Promise.resolve("ok");
    });

    expect(result).toBe("ok");
    expect(events).toEqual(["one", "last"]);
    expect(mockLogger.error).toHaveBeenCalledTimes(2);
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ error: "sync follow-up failed" }),
      "Follow-up work failed after commit",
    );
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ error: "async follow-up failed" }),
      "Follow-up work failed after commit",
    );
  });
});
