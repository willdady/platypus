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

type Outcome = "blocked" | "ran" | "failed";
type InvitationCreateService = typeof import("./invitation-create.ts");
type BackendModule = typeof import("../index.ts");

let scratch: ScratchPostgres;
let pool: BackendModule["pool"];
let holder: pg.Client;
let watcher: pg.Client;
let createInvitation: InvitationCreateService["createInvitation"];
let ready = false;

beforeAll(async () => {
  scratch = await createScratchPostgres("invitation_create");
  process.env.DATABASE_URL = scratch.url;
  ({ createInvitation } = await import("./invitation-create.ts"));
  ({ pool } = await import("../index.ts"));
  holder = new pg.Client({ connectionString: scratch.url });
  watcher = new pg.Client({ connectionString: scratch.url });
  await holder.connect();
  await watcher.connect();
  ready = true;
});

afterAll(async () => {
  if (!ready) return;
  await pool.end();
  await holder.end();
  await watcher.end();
  await scratch.drop();
});

beforeEach(async () => {
  await holder.query(`
    DELETE FROM "invitation";
    DELETE FROM "organization";
    DELETE FROM "user";
    INSERT INTO "user" ("id", "name", "email", "role") VALUES
      ('u-admin', 'Ada', 'ada@example.com', 'user'),
      ('u-admin2', 'Bea', 'bea@example.com', 'user'),
      ('u-super', 'Super', 'super@example.com', 'admin');
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role") VALUES
      ('m-admin', 'org-1', 'u-admin', 'admin'),
      ('m-admin2', 'org-1', 'u-admin2', 'admin');
  `);
});

const invitationIds = async () =>
  (
    await watcher.query<{ id: string }>(
      `SELECT "id" FROM "invitation" ORDER BY "id"`,
    )
  ).rows.map((row) => row.id);

// why: pg_blocking_pids names the connections waiting behind the lock, so the race settles either way
const waitForBlockedBy = async (call: Promise<unknown>): Promise<Outcome> => {
  const { rows } = await holder.query<{ pid: number }>(
    "SELECT pg_backend_pid() AS pid",
  );
  const pid = rows[0].pid;
  let watching = true;
  const waitForWaiter = async (): Promise<Outcome> => {
    while (watching) {
      const { rows: waiting } = await watcher.query<{ count: number }>(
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

const create = () =>
  createInvitation({
    orgId: "org-1",
    inviter: { id: "u-admin", isSuperAdmin: false },
    email: "invitee@example.com",
    workspaceName: null,
    blueprintIds: [],
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  });

const whileOrganizationLocked = async <T>(
  act: () => Promise<T>,
  whileLocked: () => Promise<void>,
): Promise<T> => {
  await holder.query("BEGIN");
  await holder.query(
    `SELECT "id" FROM "organization" WHERE "id" = 'org-1' FOR UPDATE`,
  );
  const call = act();
  call.catch(() => {});
  try {
    expect(await waitForBlockedBy(call)).toBe("blocked");
    await whileLocked();
    await holder.query("COMMIT");
  } catch (error) {
    await holder.query("ROLLBACK");
    throw error;
  }
  return await call;
};

describe("createInvitation's Organization row lock", () => {
  it("makes an invitation create wait for the lock", async () => {
    const created = await whileOrganizationLocked(create, async () => {});

    expect(created).toMatchObject({
      email: "invitee@example.com",
      organizationId: "org-1",
      invitedBy: "u-admin",
      status: "pending",
    });
    expect(await invitationIds()).toHaveLength(1);
  });

  it("refuses when the inviter is demoted while the create waits on the lock", async () => {
    const created = await whileOrganizationLocked(create, async () => {
      await holder.query(
        `UPDATE "organization_member" SET "role" = 'member' WHERE "id" = 'm-admin'`,
      );
    });

    expect(created).toBeNull();
    expect(await invitationIds()).toEqual([]);
  });

  it("creates for a super admin with no membership", async () => {
    const created = await createInvitation({
      orgId: "org-1",
      inviter: { id: "u-super", isSuperAdmin: true },
      email: "invitee@example.com",
      workspaceName: null,
      blueprintIds: [],
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    expect(created).toMatchObject({ invitedBy: "u-super" });
  });
});
