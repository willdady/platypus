import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedPglite } from "./migrated-pglite.test-fixtures.ts";

let pg: PGlite;
beforeEach(async () => {
  pg = await migratedPglite();
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support'), ('ws-2', 'org-1', 'u1', 'Sales');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'org-1', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "agent" ("id", "organization_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('shared-1', 'org-1', 'p1', 'Helper', 'Helps', 'm', 0);
    INSERT INTO "workspace_agent_hidden" ("workspace_id", "agent_id")
      VALUES ('ws-1', 'shared-1'), ('ws-2', 'shared-1');
  `);
}, 60_000);
afterEach(() => pg.close());

const hidden = async () =>
  (
    await pg.query<{ workspace_id: string }>(
      `SELECT "workspace_id" FROM "workspace_agent_hidden" ORDER BY 1`,
    )
  ).rows.map((r) => r.workspace_id);

describe("workspace_agent_hidden foreign keys", () => {
  it("refuses a second hidden mark of the same Agent in one Workspace", async () => {
    await expect(
      pg.exec(
        `INSERT INTO "workspace_agent_hidden" ("workspace_id", "agent_id") VALUES ('ws-1', 'shared-1')`,
      ),
    ).rejects.toThrow(/duplicate key/);
  });

  it("deletes a Workspace's hidden marks with the Workspace", async () => {
    await pg.exec(`DELETE FROM "workspace" WHERE "id" = 'ws-1'`);

    expect(await hidden()).toEqual(["ws-2"]);
  });

  it("deletes an Agent's hidden marks in every Workspace with the Agent", async () => {
    await pg.exec(`DELETE FROM "agent" WHERE "id" = 'shared-1'`);

    expect(await hidden()).toEqual([]);
  });

  it("stamps created_at and indexes agent_id", async () => {
    const row = (
      await pg.query<{ created_at: Date }>(
        `SELECT "created_at" FROM "workspace_agent_hidden" WHERE "workspace_id" = 'ws-1' AND "agent_id" = 'shared-1'`,
      )
    ).rows[0];
    expect(row.created_at).toBeInstanceOf(Date);

    const indexes = (
      await pg.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes WHERE tablename = 'workspace_agent_hidden' ORDER BY indexname`,
      )
    ).rows.map((r) => r.indexname);
    expect(indexes).toContain("idx_workspace_agent_hidden_agent_id");
  });
});
