import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedPglite } from "./migrated-pglite.test-fixtures.ts";

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'org-1', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || 'ws-1', 'ws-1', 'provider', 'p1');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p1', 'Helper', 'Helps', 'm', 0);
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
      VALUES ('session-1', 'ws-1', 'agent-1'), ('session-2', 'ws-1', 'agent-1');
  `);
}, 60_000);

afterAll(() => pg.close());

describe("user_fact foreign keys and checks", () => {
  it("refuses an author outside the allowed set", async () => {
    await expect(
      pg.exec(`
        INSERT INTO "user_fact" ("id", "workspace_id", "text", "author")
          VALUES ('fact-bad', 'ws-1', 'Something', 'system');
      `),
    ).rejects.toThrow(/user_fact_author_allowed/);
  });

  it("keeps a Session's facts and clears their link when the Session is deleted", async () => {
    await pg.exec(`
      INSERT INTO "user_fact" ("id", "workspace_id", "text", "author", "agent_session_id")
        VALUES ('fact-1', 'ws-1', 'Remembered in a Session', 'agent', 'session-1');
      DELETE FROM "agent_session" WHERE "id" = 'session-1';
    `);

    const { rows } = await pg.query<{ agent_session_id: string | null }>(
      `SELECT "agent_session_id" FROM "user_fact" WHERE "id" = 'fact-1'`,
    );
    expect(rows).toEqual([{ agent_session_id: null }]);
  });

  it("deletes the Workspace's facts with the Workspace", async () => {
    await pg.exec(`
      INSERT INTO "user_fact" ("id", "workspace_id", "text", "author", "agent_session_id")
        VALUES ('fact-2', 'ws-1', 'Kept until the Workspace goes', 'user', 'session-2');
      DELETE FROM "workspace" WHERE "id" = 'ws-1';
    `);

    const { rows } = await pg.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM "user_fact"`,
    );
    expect(rows[0].n).toBe(0);
  });
});
