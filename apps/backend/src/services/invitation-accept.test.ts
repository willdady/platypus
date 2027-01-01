import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";

const { holder } = vi.hoisted(() => {
  const holder: { db?: ReturnType<typeof drizzle> } = {};
  return { holder };
});
vi.mock("../index.ts", () => ({
  get db() {
    return holder.db;
  },
}));

const { acceptInvitationForUser } = await import("./invitation-accept.ts");

let pg: PGlite;
beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);

  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now()),
             ('admin', 'Admin', 'admin@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
  `);
}, 60_000);
afterAll(() => pg.close());

const invite = (id: string, email: string) =>
  pg.query(
    `INSERT INTO "invitation" ("id", "email", "organization_id", "invited_by", "token", "expires_at")
       VALUES ($1, $2, 'org-1', 'admin', $3, now() + interval '7 days')`,
    [id, email, id],
  );

describe("acceptInvitationForUser", () => {
  it("accepts an invitation whose Blueprint has a legacy Anthropic embedding Provider", async () => {
    await pg.exec(`
      INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
        VALUES ('u2', 'Sam', 'sam@example.com', true, now(), now());
      INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id", "embedding_model_id")
        VALUES ('p-legacy', 'org-1', 'Claude', 'Anthropic', 'test-key', '[]', 'claude', 'old-embedding');
      INSERT INTO "blueprint" ("id", "organization_id", "name", "memory_embedding_provider_id", "memory_extraction_provider_id", "context")
        VALUES ('bp-legacy', 'org-1', 'Legacy defaults', 'p-legacy', 'p-legacy', 'Welcome');
      INSERT INTO "blueprint_item" ("id", "blueprint_id", "resource_type", "resource_id")
        VALUES ('bi-legacy', 'bp-legacy', 'provider', 'p-legacy');
    `);
    await invite("inv-legacy", "sam@example.com");
    await pg.exec(`
      INSERT INTO "invitation_blueprint" ("id", "invitation_id", "blueprint_id", "position")
        VALUES ('ib-legacy', 'inv-legacy', 'bp-legacy', 0);
    `);

    const result = await acceptInvitationForUser("inv-legacy", {
      id: "u2",
      name: "Sam",
      email: "sam@example.com",
    });
    expect(result.outcome).toBe("accepted");
    if (result.outcome !== "accepted")
      throw new Error("Expected an accepted invitation");

    const { rows } = await pg.query(
      `SELECT w."owner_id", w."memory_embedding_provider_id", w."memory_extraction_provider_id", w."context", i."status"
         FROM "workspace" w
         JOIN "organization_member" m ON m."organization_id" = w."organization_id" AND m."user_id" = w."owner_id"
         JOIN "attachment" a ON a."workspace_id" = w."id" AND a."resource_type" = 'provider' AND a."resource_id" = 'p-legacy'
         JOIN "invitation" i ON i."id" = 'inv-legacy'
         WHERE w."id" = $1`,
      [result.workspaceId],
    );
    expect(rows).toEqual([
      {
        owner_id: "u2",
        memory_embedding_provider_id: null,
        memory_extraction_provider_id: "p-legacy",
        context: "Welcome",
        status: "accepted",
      },
    ]);
  });

  it("ignores a Blueprint belonging to another Organization", async () => {
    await pg.exec(`
      INSERT INTO "organization" ("id", "name") VALUES ('org-2', 'Other');
      INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
        VALUES ('u3', 'Tess', 'tess@example.com', true, now(), now());
      INSERT INTO "blueprint" ("id", "organization_id", "name", "context")
        VALUES ('bp-other', 'org-2', 'Other defaults', 'Other context');
      INSERT INTO "blueprint_item" ("id", "blueprint_id", "resource_type", "resource_id")
        VALUES ('bi-other', 'bp-other', 'agent', 'other-agent');
    `);
    await invite("inv-other-org-bp", "tess@example.com");
    await pg.exec(`
      INSERT INTO "invitation_blueprint" ("id", "invitation_id", "blueprint_id", "position")
        VALUES ('ib-other-org', 'inv-other-org-bp', 'bp-other', 0);
    `);

    const result = await acceptInvitationForUser("inv-other-org-bp", {
      id: "u3",
      name: "Tess",
      email: "tess@example.com",
    });
    expect(result.outcome).toBe("accepted");
    if (result.outcome !== "accepted")
      throw new Error("Expected an accepted invitation");

    const { rows } = await pg.query(
      `SELECT w."context", count(a."id")::int AS attached
         FROM "workspace" w
         LEFT JOIN "attachment" a ON a."workspace_id" = w."id"
         WHERE w."id" = $1
         GROUP BY w."id"`,
      [result.workspaceId],
    );
    expect(rows).toEqual([{ context: null, attached: 0 }]);
  });

  it("attaches a Blueprint Agent's needs to the accepted Workspace", async () => {
    await pg.exec(`
      INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
        VALUES ('u4', 'Nora', 'nora@example.com', true, now(), now());
      INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
        VALUES ('p-needs', 'org-1', 'Needs Provider', 'OpenAI', 'test-key', '[]', 'm');
      INSERT INTO "skill" ("id", "organization_id", "name", "description", "body")
        VALUES ('s-needs', 'org-1', 'Needs Skill', 'A skill', 'Do it');
      INSERT INTO "agent" ("id", "organization_id", "provider_id", "name", "description", "model_id", "skill_ids", "sub_agent_ids", "avatar_color")
        VALUES
          ('a-needs-root', 'org-1', 'p-needs', 'Needs Root', 'Helps', 'm', '["s-needs"]'::jsonb, '["a-needs-child"]'::jsonb, 0),
          ('a-needs-child', 'org-1', 'p-needs', 'Needs Child', 'Helps', 'm', '[]'::jsonb, '["a-needs-root"]'::jsonb, 0);
      INSERT INTO "blueprint" ("id", "organization_id", "name")
        VALUES ('bp-needs', 'org-1', 'Needs kit');
      INSERT INTO "blueprint_item" ("id", "blueprint_id", "resource_type", "resource_id")
        VALUES ('bi-needs', 'bp-needs', 'agent', 'a-needs-root');
    `);
    await invite("inv-needs", "nora@example.com");
    await pg.exec(`
      INSERT INTO "invitation_blueprint" ("id", "invitation_id", "blueprint_id", "position")
        VALUES ('ib-needs', 'inv-needs', 'bp-needs', 0);
    `);

    const result = await acceptInvitationForUser("inv-needs", {
      id: "u4",
      name: "Nora",
      email: "nora@example.com",
    });
    expect(result.outcome).toBe("accepted");
    if (result.outcome !== "accepted")
      throw new Error("Expected an accepted invitation");

    const { rows } = await pg.query<{
      resource_type: string;
      resource_id: string;
    }>(
      `SELECT "resource_type", "resource_id" FROM "attachment" WHERE "workspace_id" = $1`,
      [result.workspaceId],
    );
    expect(
      rows.map((row) => `${row.resource_type}:${row.resource_id}`).sort(),
    ).toEqual([
      "agent:a-needs-child",
      "agent:a-needs-root",
      "provider:p-needs",
      "skill:s-needs",
    ]);
  });

  it("leaves one membership when two invitations to the same Organization are accepted", async () => {
    await invite("inv-a", "jane@example.com");
    await invite("inv-b", "jane@work.example.com");

    const results = await Promise.all([
      acceptInvitationForUser("inv-a", {
        id: "u1",
        name: "Jane",
        email: "jane@example.com",
      }),
      acceptInvitationForUser("inv-b", {
        id: "u1",
        name: "Jane",
        email: "jane@work.example.com",
      }),
    ]);

    expect(results.map((r) => r.outcome)).toEqual(["accepted", "accepted"]);
    const { rows } = await pg.query(
      `SELECT 1 FROM "organization_member" WHERE "organization_id" = 'org-1' AND "user_id" = 'u1'`,
    );
    expect(rows).toHaveLength(1);
  });
});
