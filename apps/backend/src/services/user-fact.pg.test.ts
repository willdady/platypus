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
import { ConflictError, NotFoundError } from "../errors.ts";

vi.unmock("../index.ts");
vi.unmock("../auth.ts");

type UserFactService = typeof import("./user-fact.ts");
type BackendModule = typeof import("../index.ts");

let scratch: ScratchPostgres;
let pool: BackendModule["pool"];
let db: BackendModule["db"];
let client: pg.Client;
let createUserFact: UserFactService["createUserFact"];
let updateUserFact: UserFactService["updateUserFact"];
let deleteUserFact: UserFactService["deleteUserFact"];
let listUserFacts: UserFactService["listUserFacts"];
let rememberAgentFact: UserFactService["rememberAgentFact"];
let forgetAgentFacts: UserFactService["forgetAgentFacts"];
let ready = false;

beforeAll(async () => {
  scratch = await createScratchPostgres("user_fact");
  process.env.DATABASE_URL = scratch.url;
  ({
    createUserFact,
    updateUserFact,
    deleteUserFact,
    listUserFacts,
    rememberAgentFact,
    forgetAgentFacts,
  } = await import("./user-fact.ts"));
  ({ db, pool } = await import("../index.ts"));
  client = new pg.Client({ connectionString: scratch.url });
  await client.connect();
  ready = true;
});

afterAll(async () => {
  if (!ready) return;
  await pool.end();
  await client.end();
  await scratch.drop();
});

beforeEach(async () => {
  await client.query(`
    DELETE FROM "user_fact";
    DELETE FROM "trigger";
    DELETE FROM "agent";
    DELETE FROM "organization";
    DELETE FROM "user";
    INSERT INTO "user" ("id", "name", "email") VALUES
      ('u1', 'Jane', 'jane@example.com'),
      ('u2', 'Nina', 'nina@example.com');
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "user_fact" ("id", "workspace_id", "text", "author")
      SELECT 'fact-' || n, 'ws-1', 'Fact ' || n, 'user'
      FROM generate_series(1, 99) AS n;
  `);
});

const waitForBlockedBy = async (
  call: Promise<unknown>,
): Promise<"blocked" | "ran" | "failed"> => {
  const { rows } = await client.query<{ pid: number }>(
    "SELECT pg_backend_pid() AS pid",
  );
  const pid = rows[0].pid;
  let watching = true;
  const waitForWaiter = async (): Promise<"blocked" | "ran"> => {
    while (watching) {
      const { rows: waiting } = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM pg_stat_activity
           WHERE $1 = ANY(pg_blocking_pids(pid))`,
        [pid],
      );
      if (waiting[0].count > 0) return "blocked";
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return "ran";
  };
  try {
    return await Promise.race([
      call.then(
        () => "ran" as const,
        () => "failed" as const,
      ),
      waitForWaiter(),
    ]);
  } finally {
    watching = false;
  }
};

describe("createUserFact at the Workspace limit", () => {
  it("lets only one of two simultaneous requests through at 99 facts", async () => {
    const outcomes = await Promise.allSettled([
      createUserFact(
        db,
        { workspaceId: "ws-1", ownerId: "u1" },
        { text: "One" },
      ),
      createUserFact(
        db,
        { workspaceId: "ws-1", ownerId: "u1" },
        { text: "Two" },
      ),
    ]);

    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.filter((o) => o.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictError);
    expect((await listUserFacts(db, { workspaceId: "ws-1" })).length).toBe(100);
  });

  it("refuses a create whose Owner id does not match the Workspace", async () => {
    await expect(
      createUserFact(
        db,
        { workspaceId: "ws-1", ownerId: "u2" },
        { text: "Not mine" },
      ),
    ).rejects.toThrow(NotFoundError);

    expect((await listUserFacts(db, { workspaceId: "ws-1" })).length).toBe(99);
  });

  it("refuses a create whose Owner changes while it waits for the lock", async () => {
    await client.query("BEGIN");
    await client.query(
      `SELECT "id" FROM "workspace" WHERE "id" = 'ws-1' FOR UPDATE`,
    );
    const call = createUserFact(
      db,
      { workspaceId: "ws-1", ownerId: "u1" },
      { text: "Late fact" },
    );
    void call.catch(() => {});
    try {
      expect(await waitForBlockedBy(call)).toBe("blocked");
      await client.query(
        `UPDATE "workspace" SET "owner_id" = 'u2' WHERE "id" = 'ws-1'`,
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }

    await expect(call).rejects.toThrow(NotFoundError);
    expect((await listUserFacts(db, { workspaceId: "ws-1" })).length).toBe(99);
  });
});

describe("adding a fact that is already saved", () => {
  const add = (text: string) =>
    createUserFact(db, { workspaceId: "ws-1", ownerId: "u1" }, { text });

  it("takes over a fact the job or an Agent wrote instead of adding a copy", async () => {
    await client.query(
      `UPDATE "user_fact" SET "author" = 'job', "text" = 'Lives in Melbourne Australia.'
       WHERE "id" = 'fact-1'`,
    );

    expect(await add("Lives in Melbourne, Australia.")).toMatchObject({
      id: "fact-1",
      text: "Lives in Melbourne, Australia.",
      author: "user",
    });
    expect(await listUserFacts(db, { workspaceId: "ws-1" })).toHaveLength(99);
  });

  it("refuses a copy of a fact the User wrote", async () => {
    await expect(add("fact 1.")).rejects.toBeInstanceOf(ConflictError);
    expect(await listUserFacts(db, { workspaceId: "ws-1" })).toHaveLength(99);
  });

  it("saves one of two simultaneous Agent saves of the same fact", async () => {
    const save = (text: string) =>
      rememberAgentFact(
        db,
        { workspaceId: "ws-1", ownerId: "u1", agentSessionId: "current" },
        { text },
      );
    await client.query(`
      INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p-1', 'org-1', 'P', 'OpenAI', 'k', '[]', 'm');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-1' || '-' || 'ws-1', 'ws-1', 'provider', 'p-1');
      INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
        VALUES ('a-1', 'ws-1', 'p-1', 'A', 'D', 'm', 0);
      INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
        VALUES ('current', 'ws-1', 'a-1');
    `);

    await Promise.all([save("Drinks tea"), save("Drinks tea.")]);

    expect(await listUserFacts(db, { workspaceId: "ws-1" })).toHaveLength(100);
  });
});

describe("editing a User fact", () => {
  const edit = (factId: string, text: string, ownerId = "u1") =>
    updateUserFact(db, { workspaceId: "ws-1", ownerId }, factId, { text });

  it.each(["user", "agent", "job"] as const)(
    "refuses an edit that matches a fact %s wrote, leaving both facts unchanged",
    async (author) => {
      await client.query(
        `UPDATE "user_fact" SET "text" = 'Lives in Melbourne.', "author" = $1
         WHERE "id" = 'fact-1'`,
        [author],
      );
      const before = await client.query(
        `SELECT "id", "text", "author", "updated_at" FROM "user_fact"
         WHERE "id" IN ('fact-1', 'fact-2') ORDER BY "id"`,
      );

      await expect(edit("fact-2", "lives in melbourne")).rejects.toThrow(
        ConflictError,
      );

      const after = await client.query(
        `SELECT "id", "text", "author", "updated_at" FROM "user_fact"
         WHERE "id" IN ('fact-1', 'fact-2') ORDER BY "id"`,
      );
      expect(after.rows).toEqual(before.rows);
    },
  );

  it("allows an edit that changes only the fact's own case or spacing", async () => {
    await client.query(
      `UPDATE "user_fact" SET "text" = 'Lives in Melbourne.' WHERE "id" = 'fact-1'`,
    );

    expect(await edit("fact-1", "  LIVES IN   melbourne  ")).toMatchObject({
      id: "fact-1",
      text: "LIVES IN   melbourne",
      author: "user",
    });
  });

  it("allows saving a fact with its own text unchanged", async () => {
    expect(await edit("fact-1", "Fact 1")).toMatchObject({
      id: "fact-1",
      text: "Fact 1",
      author: "user",
    });
  });

  it("refuses an edit that matches another fact, leaving both as they were", async () => {
    await client.query(
      `UPDATE "user_fact" SET "text" = 'Lives in Melbourne.' WHERE "id" = 'fact-1'`,
    );

    await expect(edit("fact-2", "Lives in Melbourne")).rejects.toThrow(
      ConflictError,
    );

    const { rows } = await client.query<{ id: string; text: string }>(
      `SELECT "id", "text" FROM "user_fact"
       WHERE "id" IN ('fact-1', 'fact-2') ORDER BY "id"`,
    );
    expect(rows).toEqual([
      { id: "fact-1", text: "Lives in Melbourne." },
      { id: "fact-2", text: "Fact 2" },
    ]);
  });

  it("returns NotFound for an unknown fact id even when its text matches another fact", async () => {
    await expect(edit("missing-fact", "Fact 1")).rejects.toThrow(NotFoundError);
  });

  it("lets only one of two simultaneous edits take the same text", async () => {
    const outcomes = await Promise.allSettled([
      edit("fact-1", "Lives in Melbourne"),
      edit("fact-2", "lives in melbourne"),
    ]);

    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.filter((o) => o.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictError);
    const { rows } = await client.query<{ id: string; text: string }>(
      `SELECT "id", "text" FROM "user_fact"
       WHERE "id" IN ('fact-1', 'fact-2') ORDER BY "id"`,
    );
    expect(rows).toHaveLength(2);
    expect(
      rows.filter(
        (row) =>
          row.text.toLowerCase().replace(/\.$/, "") === "lives in melbourne",
      ),
    ).toHaveLength(1);
    expect(
      rows.filter((row) => ["Fact 1", "Fact 2"].includes(row.text)),
    ).toHaveLength(1);
  });

  it("refuses an edit whose Owner id does not match the Workspace", async () => {
    await expect(edit("fact-1", "Not mine", "u2")).rejects.toThrow(
      NotFoundError,
    );

    const { rows } = await client.query<{ text: string }>(
      `SELECT "text" FROM "user_fact" WHERE "id" = 'fact-1'`,
    );
    expect(rows).toEqual([{ text: "Fact 1" }]);
  });

  it("refuses an edit whose Owner changes while it waits for the lock", async () => {
    await client.query("BEGIN");
    await client.query(
      `SELECT "id" FROM "workspace" WHERE "id" = 'ws-1' FOR UPDATE`,
    );
    const call = edit("fact-1", "Late edit");
    void call.catch(() => {});
    try {
      expect(await waitForBlockedBy(call)).toBe("blocked");
      await client.query(
        `UPDATE "workspace" SET "owner_id" = 'u2' WHERE "id" = 'ws-1'`,
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }

    await expect(call).rejects.toThrow(NotFoundError);
    const { rows } = await client.query<{ text: string }>(
      `SELECT "text" FROM "user_fact" WHERE "id" = 'fact-1'`,
    );
    expect(rows).toEqual([{ text: "Fact 1" }]);
  });
});

describe("deleting a User fact", () => {
  const remove = (factId: string, ownerId = "u1") =>
    deleteUserFact(db, { workspaceId: "ws-1", ownerId }, factId);

  it("refuses a delete whose Owner id does not match the Workspace", async () => {
    await expect(remove("fact-1", "u2")).rejects.toThrow(NotFoundError);

    const { rows } = await client.query<{ id: string }>(
      `SELECT "id" FROM "user_fact" WHERE "id" = 'fact-1'`,
    );
    expect(rows).toEqual([{ id: "fact-1" }]);
  });

  it("refuses a delete whose Owner changes while it waits for the lock", async () => {
    await client.query("BEGIN");
    await client.query(
      `SELECT "id" FROM "workspace" WHERE "id" = 'ws-1' FOR UPDATE`,
    );
    const call = remove("fact-1");
    void call.catch(() => {});
    try {
      expect(await waitForBlockedBy(call)).toBe("blocked");
      await client.query(
        `UPDATE "workspace" SET "owner_id" = 'u2' WHERE "id" = 'ws-1'`,
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }

    await expect(call).rejects.toThrow(NotFoundError);
    const { rows } = await client.query<{ id: string }>(
      `SELECT "id" FROM "user_fact" WHERE "id" = 'fact-1'`,
    );
    expect(rows).toEqual([{ id: "fact-1" }]);
  });
});

describe("Agent fact writes under the Workspace lock", () => {
  it("does not delete a fact the User edits while forgetAgentFacts waits for the lock", async () => {
    await client.query(
      `UPDATE "user_fact" SET "author" = 'agent', "text" = 'Old fact'
       WHERE "id" = 'fact-1'`,
    );
    await client.query("BEGIN");
    await client.query(
      `SELECT "id" FROM "workspace" WHERE "id" = 'ws-1' FOR UPDATE`,
    );
    const call = forgetAgentFacts(
      db,
      { workspaceId: "ws-1", ownerId: "u1", agentSessionId: "current" },
      { factIds: ["fact-1"], terms: [] },
    );
    void call.catch(() => {});
    try {
      expect(await waitForBlockedBy(call)).toBe("blocked");
      await client.query(
        `UPDATE "user_fact" SET "author" = 'user', "text" = 'User edit'
         WHERE "id" = 'fact-1'`,
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }

    const outcome = await call;
    expect(outcome.deleted).toEqual([]);
    expect(outcome.notDeleted).toEqual([
      expect.objectContaining({ id: "fact-1", text: "User edit" }),
    ]);
    const { rows } = await client.query<{
      text: string;
      author: string;
    }>(`SELECT "text", "author" FROM "user_fact" WHERE "id" = 'fact-1'`);
    expect(rows).toEqual([{ text: "User edit", author: "user" }]);
  });

  it("does not replace a fact the User edits while rememberAgentFact waits for the lock", async () => {
    await client.query(
      `UPDATE "user_fact" SET "author" = 'agent', "text" = 'Old fact'
       WHERE "id" = 'fact-1'`,
    );
    await client.query("BEGIN");
    await client.query(
      `SELECT "id" FROM "workspace" WHERE "id" = 'ws-1' FOR UPDATE`,
    );
    const call = rememberAgentFact(
      db,
      { workspaceId: "ws-1", ownerId: "u1", agentSessionId: "current" },
      { text: "Agent edit", replaceFactId: "fact-1" },
    );
    void call.catch(() => {});
    try {
      expect(await waitForBlockedBy(call)).toBe("blocked");
      await client.query(
        `UPDATE "user_fact" SET "author" = 'user', "text" = 'User edit'
         WHERE "id" = 'fact-1'`,
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }

    const outcome = await call;
    expect(outcome.status).toBe("userAuthored");
    const { rows } = await client.query<{
      text: string;
      author: string;
    }>(`SELECT "text", "author" FROM "user_fact" WHERE "id" = 'fact-1'`);
    expect(rows).toEqual([{ text: "User edit", author: "user" }]);
  });
});
