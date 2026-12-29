import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0117_turn_record";

let pg: PGlite;

const sessions = async () =>
  (await pg.query(`SELECT * FROM "agent_session" ORDER BY "id"`)).rows;
let before: unknown[];

beforeAll(async () => {
  pg = await migratedPglite(MIGRATION);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'org-1', 'P', 'OpenAI', 'k', 'm', '[]');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-1', 'ws-1', 'p1', 'Agent', 'Helps', 'm');
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "status")
      VALUES ('done', 'ws-1', 'agent-1', 'succeeded'),
             ('live', 'ws-1', 'agent-1', 'running');
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "status", "parent_agent_session_id")
      VALUES ('task', 'ws-1', 'agent-1', 'failed', 'done');
  `);
  before = await sessions();
  await applyMigration(pg, MIGRATION);
}, 120_000);

afterAll(() => pg.close());

describe(MIGRATION, () => {
  it("leaves the Sessions a database already holds as they are, with no invented Turn records", async () => {
    expect(before).toHaveLength(3);
    expect(await sessions()).toEqual(before);
    expect((await pg.query(`SELECT * FROM "agent_session_turn"`)).rows).toEqual(
      [],
    );
  });
});
