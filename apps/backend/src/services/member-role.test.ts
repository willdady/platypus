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
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { ConflictError, NotFoundError, ValidationError } from "../errors.ts";

const { holder } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
}));
vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

const { changeMemberRole } = await import("./member-role.ts");

let pg: PGlite;
beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  await pg.exec(`
    DELETE FROM "organization";
    DELETE FROM "user";
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at") VALUES
      ('u-a', 'Ada', 'ada@example.com', true, now(), now()),
      ('u-b', 'Bea', 'bea@example.com', true, now(), now()),
      ('u-c', 'Cal', 'cal@example.com', true, now(), now()),
      ('super', 'Sue', 'sue@example.com', true, now(), now());
    UPDATE "user" SET "role" = 'admin' WHERE "id" = 'super';
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme'), ('org-2', 'Other');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role") VALUES
      ('m-a', 'org-1', 'u-a', 'admin'),
      ('m-b', 'org-1', 'u-b', 'admin'),
      ('m-c', 'org-1', 'u-c', 'member'),
      ('m-c-2', 'org-2', 'u-c', 'admin');
  `);
});

const admins = async () =>
  (
    await pg.query<{ id: string }>(
      `SELECT "id" FROM "organization_member"
         WHERE "organization_id" = 'org-1' AND "role" = 'admin' ORDER BY "id"`,
    )
  ).rows.map((r) => r.id);

const invitationIds = async () =>
  (
    await pg.query<{ id: string }>(
      `SELECT "id" FROM "invitation" ORDER BY "id"`,
    )
  ).rows.map((r) => r.id);

describe("changeMemberRole", () => {
  it("demotes an admin while another admin remains", async () => {
    const updated = await changeMemberRole({
      orgId: "org-1",
      memberId: "m-b",
      role: "member",
      actorUserId: "u-a",
    });

    expect(updated).toMatchObject({ id: "m-b", role: "member" });
    expect(await admins()).toEqual(["m-a"]);
  });

  it("promotes a member", async () => {
    await pg.exec(`
      INSERT INTO "invitation" ("id", "email", "organization_id", "invited_by", "status", "token", "expires_at")
        VALUES ('inv-a', 'a@example.com', 'org-1', 'u-c', 'pending', 'tok-a', now() + interval '7 days');
    `);

    await changeMemberRole({
      orgId: "org-1",
      memberId: "m-c",
      role: "admin",
      actorUserId: "u-a",
    });

    expect(await admins()).toEqual(["m-a", "m-b", "m-c"]);
    expect(await invitationIds()).toEqual(["inv-a"]);
  });

  it("leaves pending invitations when a member is set to member again", async () => {
    await pg.exec(`
      INSERT INTO "invitation" ("id", "email", "organization_id", "invited_by", "status", "token", "expires_at")
        VALUES ('inv-c', 'c@example.com', 'org-1', 'u-c', 'pending', 'tok-c', now() + interval '7 days');
    `);

    await changeMemberRole({
      orgId: "org-1",
      memberId: "m-c",
      role: "member",
      actorUserId: "u-a",
    });

    expect(await invitationIds()).toEqual(["inv-c"]);
  });

  it("revokes the demoted admin's pending invitations in this Organization only", async () => {
    await pg.exec(`
      INSERT INTO "invitation" ("id", "email", "organization_id", "invited_by", "status", "token", "expires_at") VALUES
        ('inv-b-pending', 'one@example.com', 'org-1', 'u-b', 'pending', 'tok-1', now() + interval '7 days'),
        ('inv-b-accepted', 'two@example.com', 'org-1', 'u-b', 'accepted', 'tok-2', now() + interval '7 days'),
        ('inv-b-other-org', 'three@example.com', 'org-2', 'u-b', 'pending', 'tok-3', now() + interval '7 days'),
        ('inv-a-pending', 'four@example.com', 'org-1', 'u-a', 'pending', 'tok-4', now() + interval '7 days');
    `);

    await changeMemberRole({
      orgId: "org-1",
      memberId: "m-b",
      role: "member",
      actorUserId: "u-a",
    });

    expect(await invitationIds()).toEqual([
      "inv-a-pending",
      "inv-b-accepted",
      "inv-b-other-org",
    ]);
  });

  it("refuses to demote yourself", async () => {
    await expect(
      changeMemberRole({
        orgId: "org-1",
        memberId: "m-a",
        role: "member",
        actorUserId: "u-a",
      }),
    ).rejects.toThrow(
      new ValidationError("You cannot demote yourself from admin"),
    );
    expect(await admins()).toEqual(["m-a", "m-b"]);
  });

  it.each(["member", "admin"] as const)(
    "answers not found to a member of another Organization (%s)",
    async (role) => {
      await expect(
        changeMemberRole({
          orgId: "org-1",
          memberId: "m-c-2",
          role,
          actorUserId: "u-a",
        }),
      ).rejects.toThrow(NotFoundError);
    },
  );

  it("refuses to demote the last admin", async () => {
    await pg.exec(
      `UPDATE "organization_member" SET "role" = 'member' WHERE "id" = 'm-a'`,
    );

    await expect(
      changeMemberRole({
        orgId: "org-1",
        memberId: "m-b",
        role: "member",
        actorUserId: "super",
      }),
    ).rejects.toThrow(
      new ConflictError("Cannot demote the last organization admin"),
    );
    expect(await admins()).toEqual(["m-b"]);
  });

  it("lets a Super Admin who isn't a member promote", async () => {
    await changeMemberRole({
      orgId: "org-1",
      memberId: "m-c",
      role: "admin",
      actorUserId: "super",
    });

    expect(await admins()).toEqual(["m-a", "m-b", "m-c"]);
  });

  it.each([
    ["themselves", "m-b"],
    ["another member", "m-c"],
  ])(
    "refuses a caller demoted since the request began who promotes %s",
    async (_who, memberId) => {
      await pg.exec(
        `UPDATE "organization_member" SET "role" = 'member' WHERE "id" = 'm-b'`,
      );

      await expect(
        changeMemberRole({
          orgId: "org-1",
          memberId,
          role: "admin",
          actorUserId: "u-b",
        }),
      ).rejects.toThrow(ConflictError);
      expect(await admins()).toEqual(["m-a"]);
    },
  );

  it("refuses a caller removed since the request began", async () => {
    await pg.exec(`DELETE FROM "organization_member" WHERE "id" = 'm-b'`);

    await expect(
      changeMemberRole({
        orgId: "org-1",
        memberId: "m-c",
        role: "admin",
        actorUserId: "u-b",
      }),
    ).rejects.toThrow(ConflictError);
    expect(await admins()).toEqual(["m-a"]);
  });

  it("leaves one admin when two admins demote each other at once", async () => {
    const results = await Promise.allSettled([
      changeMemberRole({
        orgId: "org-1",
        memberId: "m-b",
        role: "member",
        actorUserId: "u-a",
      }),
      changeMemberRole({
        orgId: "org-1",
        memberId: "m-a",
        role: "member",
        actorUserId: "u-b",
      }),
    ]);

    const rejected = results.filter((r) => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictError);
    expect(await admins()).toHaveLength(1);
  });
});
