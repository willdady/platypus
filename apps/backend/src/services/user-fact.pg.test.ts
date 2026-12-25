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
import { ConflictError } from "../errors.ts";

vi.unmock("../index.ts");
vi.unmock("../auth.ts");

type UserFactService = typeof import("./user-fact.ts");
type BackendModule = typeof import("../index.ts");

let scratch: ScratchPostgres;
let pool: BackendModule["pool"];
let db: BackendModule["db"];
let client: pg.Client;
let createUserFact: UserFactService["createUserFact"];
let listUserFacts: UserFactService["listUserFacts"];
let ready = false;

beforeAll(async () => {
  scratch = await createScratchPostgres("user_fact");
  process.env.DATABASE_URL = scratch.url;
  ({ createUserFact, listUserFacts } = await import("./user-fact.ts"));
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
    DELETE FROM "organization";
    DELETE FROM "user";
    INSERT INTO "user" ("id", "name", "email") VALUES ('u1', 'Jane', 'jane@example.com');
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "user_fact" ("id", "workspace_id", "text", "author")
      SELECT 'fact-' || n, 'ws-1', 'Fact ' || n, 'user'
      FROM generate_series(1, 99) AS n;
  `);
});

describe("createUserFact at the Workspace limit", () => {
  it("lets only one of two simultaneous requests through at 99 facts", async () => {
    const outcomes = await Promise.allSettled([
      createUserFact(db, { workspaceId: "ws-1" }, { text: "One" }),
      createUserFact(db, { workspaceId: "ws-1" }, { text: "Two" }),
    ]);

    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.filter((o) => o.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictError);
    expect((await listUserFacts(db, { workspaceId: "ws-1" })).length).toBe(100);
  });
});
