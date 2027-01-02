import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import type { MemberWorkspaceDecision } from "@platypus/schemas";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { ConflictError, NotFoundError, ValidationError } from "../errors.ts";

const { holder, cancelRun, deleteStoredPrefix } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  cancelRun: vi.fn(async (_runId: string) => {}),
  deleteStoredPrefix: vi.fn(async (_prefix: string) => {}),
}));
vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));
vi.mock("../runs/run-cancel.ts", () => ({ cancelRun }));
vi.mock("./a2a-cancel.ts", () => ({ stopRevokedA2aWork: async () => {} }));
vi.mock("../storage/utils.ts", () => ({ deleteStoredPrefix }));

const { removeMember } = await import("./member-removal.ts");

let pg: PGlite;
beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  cancelRun.mockReset();
  cancelRun.mockResolvedValue(undefined);
  deleteStoredPrefix.mockReset();
  deleteStoredPrefix.mockResolvedValue(undefined);
  await pg.exec(`
    DELETE FROM "organization";
    DELETE FROM "user";
    DELETE FROM "sandbox_teardown_failure";
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at") VALUES
      ('admin', 'Ada', 'ada@example.com', true, now(), now()),
      ('u-old', 'Olive', 'olive@example.com', true, now(), now()),
      ('u-new', 'Nina', 'nina@example.com', true, now(), now()),
      ('u-out', 'Otto', 'otto@example.com', true, now(), now()),
      ('super', 'Sue', 'sue@example.com', true, now(), now());
    UPDATE "user" SET "role" = 'admin' WHERE "id" = 'super';
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme'), ('org-2', 'Other');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role") VALUES
      ('m-admin', 'org-1', 'admin', 'admin'),
      ('m-old', 'org-1', 'u-old', 'member'),
      ('m-new', 'org-1', 'u-new', 'member'),
      ('m-old-2', 'org-2', 'u-old', 'member'),
      ('m-out', 'org-2', 'u-out', 'member');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name") VALUES
      ('ws-a', 'org-1', 'u-old', 'A'),
      ('ws-b', 'org-1', 'u-old', 'B'),
      ('ws-x', 'org-2', 'u-old', 'X');
    INSERT INTO "sandbox" ("id", "workspace_id", "name", "backend") VALUES
      ('sb-b', 'ws-b', 'Box', 'unregistered');
  `);
});

const rows = async (sql: string) => (await pg.query(sql)).rows;
const workspaces = () =>
  rows(`SELECT "id", "owner_id" FROM "workspace" ORDER BY "id"`);
const members = async () =>
  (await rows(`SELECT "id" FROM "organization_member" ORDER BY "id"`)).map(
    (r) => (r as { id: string }).id,
  );

const remove = (workspaces: MemberWorkspaceDecision[]) =>
  removeMember({
    orgId: "org-1",
    memberId: "m-old",
    actorUserId: "admin",
    workspaces,
    transferredBy: "Ada",
  });

const before = [
  { id: "ws-a", owner_id: "u-old" },
  { id: "ws-b", owner_id: "u-old" },
  { id: "ws-x", owner_id: "u-old" },
];
const allMembers = ["m-admin", "m-new", "m-old", "m-old-2", "m-out"];

describe("removeMember", () => {
  it("refuses a caller demoted since the request began", async () => {
    await pg.exec(
      `UPDATE "organization_member" SET "role" = 'member' WHERE "id" = 'm-admin'`,
    );

    await expect(
      remove([
        { workspaceId: "ws-a", action: "delete" },
        { workspaceId: "ws-b", action: "delete" },
      ]),
    ).rejects.toThrow(ConflictError);

    expect(await workspaces()).toEqual(before);
    expect(await members()).toEqual(allMembers);
  });

  it("transfers and deletes each owned Workspace, then removes the member", async () => {
    await remove([
      {
        workspaceId: "ws-a",
        action: "transfer",
        newOwnerId: "u-new",
        keepHistory: true,
      },
      { workspaceId: "ws-b", action: "delete" },
    ]);

    expect(await workspaces()).toEqual([
      { id: "ws-a", owner_id: "u-new" },
      { id: "ws-x", owner_id: "u-old" },
    ]);
    expect(await members()).toEqual(["m-admin", "m-new", "m-old-2", "m-out"]);
  });

  it("tears down a deleted Workspace's Sandbox and files after commit", async () => {
    await remove([
      {
        workspaceId: "ws-a",
        action: "transfer",
        newOwnerId: "u-new",
        keepHistory: true,
      },
      { workspaceId: "ws-b", action: "delete" },
    ]);

    expect(
      await rows(`SELECT "workspace_id" FROM "sandbox_teardown_failure"`),
    ).toEqual([{ workspace_id: "ws-b" }]);
    expect(deleteStoredPrefix).toHaveBeenCalledWith("org-1/ws-b/");
  });

  it("revokes the removed member's pending invitations in this Organization only", async () => {
    await pg.exec(`
      INSERT INTO "invitation" ("id", "email", "organization_id", "invited_by", "status", "token", "expires_at") VALUES
        ('inv-old-pending', 'one@example.com', 'org-1', 'u-old', 'pending', 'tok-1', now() + interval '7 days'),
        ('inv-old-accepted', 'two@example.com', 'org-1', 'u-old', 'accepted', 'tok-2', now() + interval '7 days'),
        ('inv-old-other-org', 'three@example.com', 'org-2', 'u-old', 'pending', 'tok-3', now() + interval '7 days'),
        ('inv-new-pending', 'four@example.com', 'org-1', 'u-new', 'pending', 'tok-4', now() + interval '7 days');
    `);

    await remove([
      {
        workspaceId: "ws-a",
        action: "transfer",
        newOwnerId: "u-new",
        keepHistory: true,
      },
      { workspaceId: "ws-b", action: "delete" },
    ]);

    expect(await rows(`SELECT "id" FROM "invitation" ORDER BY "id"`)).toEqual([
      { id: "inv-new-pending" },
      { id: "inv-old-accepted" },
      { id: "inv-old-other-org" },
    ]);
  });

  it("cancels a deleted Workspace's live Session and Trigger runs and waits before cleaning up", async () => {
    await pg.exec(`
      INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p-b', 'org-1', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-b' || '-' || 'ws-b', 'ws-b', 'provider', 'p-b');
      INSERT INTO "agent" ("id", "organization_id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
        VALUES ('a-b', NULL, 'ws-b', 'p-b', 'Agent', 'Helps', 'm', 0);
      INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
        VALUES ('t-live', 'ws-b', 'a-b', 'cron', 'Live', 'Go', '{}');
      INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "status", "run_heartbeat_at")
        VALUES ('chat-live', 'ws-b', 'a-b', 'running', now());
      INSERT INTO "trigger_run" ("id", "trigger_id", "status")
        VALUES ('run-live', 't-live', 'running');
    `);
    const stopped = new Set<string>();
    cancelRun.mockImplementation((runId: string) => {
      expect(["chat-live", "run-live"]).toContain(runId);
      setTimeout(() => {
        stopped.add(runId);
        void pg.exec(
          runId === "chat-live"
            ? `UPDATE "agent_session" SET "status" = 'cancelled' WHERE "id" = 'chat-live'`
            : `UPDATE "trigger_run" SET "status" = 'cancelled' WHERE "id" = 'run-live'`,
        );
      }, 30);
      return Promise.resolve();
    });
    let cleanupSawStopped = false;
    deleteStoredPrefix.mockImplementation((prefix: string) => {
      if (prefix === "org-1/ws-b/") cleanupSawStopped = stopped.size === 2;
      return Promise.resolve();
    });

    await remove([
      {
        workspaceId: "ws-a",
        action: "transfer",
        newOwnerId: "u-new",
        keepHistory: true,
      },
      { workspaceId: "ws-b", action: "delete" },
    ]);

    expect(cancelRun).toHaveBeenCalledWith("chat-live", {
      workspaceId: "ws-b",
    });
    expect(cancelRun).toHaveBeenCalledWith("run-live", {
      workspaceId: "ws-b",
    });
    expect(stopped).toEqual(new Set(["chat-live", "run-live"]));
    expect(cleanupSawStopped).toBe(true);
    expect(await rows(`SELECT "id" FROM "agent_session"`)).toEqual([]);
    expect(deleteStoredPrefix).toHaveBeenCalledWith("org-1/ws-b/");
  });

  it("removes a member who owns no Workspaces with no decisions", async () => {
    await pg.exec(`DELETE FROM "workspace" WHERE "organization_id" = 'org-1'`);

    await remove([]);

    expect(await members()).not.toContain("m-old");
  });

  it.each<[string, MemberWorkspaceDecision[]]>([
    ["a decision is missing", [{ workspaceId: "ws-a", action: "delete" }]],
    [
      "a decision names a Workspace the member does not own here",
      [
        { workspaceId: "ws-a", action: "delete" },
        { workspaceId: "ws-b", action: "delete" },
        { workspaceId: "ws-x", action: "delete" },
      ],
    ],
    [
      "a Workspace is decided twice",
      [
        { workspaceId: "ws-a", action: "delete" },
        { workspaceId: "ws-a", action: "delete" },
      ],
    ],
    [
      "one transfer is invalid",
      [
        { workspaceId: "ws-a", action: "delete" },
        {
          workspaceId: "ws-b",
          action: "transfer",
          newOwnerId: "u-out",
          keepHistory: true,
        },
      ],
    ],
    [
      "a transfer names the member being removed",
      [
        { workspaceId: "ws-a", action: "delete" },
        {
          workspaceId: "ws-b",
          action: "transfer",
          newOwnerId: "u-old",
          keepHistory: true,
        },
      ],
    ],
  ])("changes nothing when %s", async (_, decisions) => {
    await expect(remove(decisions)).rejects.toThrow(ValidationError);

    expect(await workspaces()).toEqual(before);
    expect(await members()).toEqual(allMembers);
    expect(
      await rows(`SELECT "workspace_id" FROM "sandbox_teardown_failure"`),
    ).toEqual([]);
    expect(deleteStoredPrefix).not.toHaveBeenCalled();
  });

  it("changes nothing when a Workspace is created for the member mid-removal", async () => {
    const transaction = holder.db!.transaction.bind(holder.db);
    vi.spyOn(holder.db!, "transaction").mockImplementationOnce(
      async (...args) => {
        await pg.exec(`INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
          VALUES ('ws-late', 'org-1', 'u-old', 'Late')`);
        return transaction(...args);
      },
    );

    await expect(
      remove([
        { workspaceId: "ws-a", action: "delete" },
        { workspaceId: "ws-b", action: "delete" },
      ]),
    ).rejects.toThrow(ValidationError);

    expect(await members()).toEqual(allMembers);
    expect(deleteStoredPrefix).not.toHaveBeenCalled();
  });

  it("refuses to remove yourself", async () => {
    await expect(
      removeMember({
        orgId: "org-1",
        memberId: "m-admin",
        actorUserId: "admin",
        workspaces: [],
        transferredBy: "Ada",
      }),
    ).rejects.toThrow(
      new ValidationError("You cannot remove yourself from the organization"),
    );
    expect(await members()).toEqual(allMembers);
  });

  it("answers not found to a member of another Organization", async () => {
    await expect(
      removeMember({
        orgId: "org-1",
        memberId: "m-out",
        actorUserId: "admin",
        workspaces: [],
        transferredBy: "Ada",
      }),
    ).rejects.toThrow(NotFoundError);
    expect(await members()).toEqual(allMembers);
  });

  it("refuses to remove the last admin", async () => {
    await expect(
      removeMember({
        orgId: "org-1",
        memberId: "m-admin",
        actorUserId: "super",
        workspaces: [],
        transferredBy: "Super",
      }),
    ).rejects.toThrow(
      new ConflictError("Cannot remove the last organization admin"),
    );
    expect(await members()).toEqual(allMembers);
  });

  it("leaves one admin when two admins remove each other at once", async () => {
    await pg.exec(
      `UPDATE "organization_member" SET "role" = 'admin' WHERE "id" = 'm-new'`,
    );

    const results = await Promise.allSettled([
      removeMember({
        orgId: "org-1",
        memberId: "m-new",
        actorUserId: "admin",
        workspaces: [],
        transferredBy: "Ada",
      }),
      removeMember({
        orgId: "org-1",
        memberId: "m-admin",
        actorUserId: "u-new",
        workspaces: [],
        transferredBy: "Nina",
      }),
    ]);

    const rejected = results.filter((r) => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictError);
    expect(
      await rows(`SELECT "id" FROM "organization_member"
        WHERE "organization_id" = 'org-1' AND "role" = 'admin'`),
    ).toHaveLength(1);
  });
});
