import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0114_revoke_unauthorized_pending_invitations";

let pg: PGlite;
beforeAll(async () => {
  // why: migrate only up to the migration so the seed reflects pre-fix data
  pg = await migratedPglite(MIGRATION);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "role")
      VALUES
        ('u-admin', 'Admin', 'admin@example.com', 'user'),
        ('u-demoted', 'Demoted', 'demoted@example.com', 'user'),
        ('u-removed', 'Removed', 'removed@example.com', 'user'),
        ('u-other-org-admin', 'Other Admin', 'other@example.com', 'user'),
        ('u-super', 'Super', 'super@example.com', 'admin');
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "organization" ("id", "name") VALUES ('org-2', 'Other');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role")
      VALUES
        ('m-admin', 'org-1', 'u-admin', 'admin'),
        ('m-demoted', 'org-1', 'u-demoted', 'member'),
        ('m-other', 'org-2', 'u-other-org-admin', 'admin');
    INSERT INTO "invitation"
      ("id", "email", "organization_id", "invited_by", "status", "token", "expires_at")
      VALUES
        ('inv-valid', 'one@example.com', 'org-1', 'u-admin', 'pending', 'tok-1', now() + interval '7 days'),
        ('inv-demoted', 'two@example.com', 'org-1', 'u-demoted', 'pending', 'tok-2', now() + interval '7 days'),
        ('inv-removed', 'three@example.com', 'org-1', 'u-removed', 'pending', 'tok-3', now() + interval '7 days'),
        ('inv-null', 'four@example.com', 'org-1', NULL, 'pending', 'tok-4', now() + interval '7 days'),
        ('inv-other-org', 'five@example.com', 'org-1', 'u-other-org-admin', 'pending', 'tok-5', now() + interval '7 days'),
        ('inv-super', 'six@example.com', 'org-1', 'u-super', 'pending', 'tok-6', now() + interval '7 days'),
        ('inv-accepted', 'seven@example.com', 'org-1', 'u-demoted', 'accepted', 'tok-7', now() + interval '7 days'),
        ('inv-declined', 'eight@example.com', 'org-1', 'u-removed', 'declined', 'tok-8', now() + interval '7 days');
  `);
}, 120_000);
afterAll(() => pg.close());

const invitationIds = async () =>
  (
    await pg.query<{ id: string }>(
      `SELECT "id" FROM "invitation" ORDER BY "id"`,
    )
  ).rows.map((r) => r.id);

describe(MIGRATION, () => {
  beforeAll(async () => {
    await applyMigration(pg, MIGRATION);
  }, 120_000);

  it("revokes pending invitations whose inviter lost admin authority or is null", async () => {
    expect(await invitationIds()).toEqual([
      "inv-accepted",
      "inv-declined",
      "inv-super",
      "inv-valid",
    ]);
  });

  it("is idempotent when applied a second time", async () => {
    const afterFirst = await invitationIds();
    await expect(applyMigration(pg, MIGRATION)).resolves.toBeUndefined();
    expect(await invitationIds()).toEqual(afterFirst);
  });
});
