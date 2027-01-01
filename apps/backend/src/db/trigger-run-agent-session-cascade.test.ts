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
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('t1', 'ws-1', 'agent-1', 'cron', 'Digest', 'Summarise', '{}');
  `);
}, 60_000);
afterAll(() => pg.close());

const count = async (table: string) =>
  (await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}"`))
    .rows[0].n;

const runWithAgentSession = (id: string) =>
  pg.exec(`
    INSERT INTO "trigger_run" ("id", "trigger_id", "status") VALUES ('${id}', 't1', 'success');
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "trigger_run_id")
      VALUES ('${id}', 'ws-1', 'agent-1', '${id}');
    INSERT INTO "agent_session_message" ("agent_session_id", "id", "role", "parts")
      VALUES ('${id}', 'msg-${id}', 'user', '[]');
    UPDATE "agent_session" SET "active_leaf_id" = 'msg-${id}' WHERE "id" = '${id}';
  `);

describe("Trigger-run Session foreign key", () => {
  it("defaults a Trigger's Extract memories to off", async () => {
    const { rows } = await pg.query<{ extract_memories: boolean }>(
      `SELECT "extract_memories" FROM "trigger" WHERE "id" = 't1'`,
    );
    expect(rows).toEqual([{ extract_memories: false }]);
  });

  it("deletes the Session and its messages with a pruned run", async () => {
    await runWithAgentSession("r1");
    await pg.exec(`DELETE FROM "trigger_run" WHERE "id" = 'r1'`);

    expect(await count("agent_session")).toBe(0);
    expect(await count("agent_session_message")).toBe(0);
  });

  it("refuses a Session bound to both an A2A endpoint and a Trigger run", async () => {
    await pg.exec(
      `INSERT INTO "trigger_run" ("id", "trigger_id", "status") VALUES ('r2', 't1', 'success')`,
    );
    await expect(
      pg.exec(`
        INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "trigger_run_id", "a2a_endpoint_id")
          VALUES ('c2', 'ws-1', 'agent-1', 'r2', 'ep-1');
      `),
    ).rejects.toThrow(/agent_session_one_binding/);
  });

  it("deletes every run's Session with the Trigger, then with the Workspace", async () => {
    await runWithAgentSession("r3");
    await pg.exec(`DELETE FROM "trigger" WHERE "id" = 't1'`);
    expect(await count("agent_session")).toBe(0);

    await pg.exec(`
      INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
        VALUES ('t1', 'ws-1', 'agent-1', 'cron', 'Digest', 'Summarise', '{}');
    `);
    await runWithAgentSession("r4");
    await pg.exec(`DELETE FROM "workspace" WHERE "id" = 'ws-1'`);
    expect(await count("agent_session")).toBe(0);
    expect(await count("trigger_run")).toBe(0);
  });
});
