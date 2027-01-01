import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "./migrated-pglite.test-fixtures.ts";
import { deleteWorkspaceRows } from "../services/workspace-delete.ts";
import { deleteOrganizationRows } from "../services/organization-delete.ts";

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
}, 60_000);
afterAll(() => pg.close());

const count = async (table: string, where = "") =>
  (
    await pg.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM "${table}" ${where}`,
    )
  ).rows[0].n;

const seedOrg = (orgId: string) =>
  pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('${orgId}-user', 'Jane', 'jane@${orgId}.example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('${orgId}', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('${orgId}-ws', '${orgId}', '${orgId}-user', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('${orgId}-p', '${orgId}', 'P', 'openai', 'k', 'm', '[]'),
             ('${orgId}-op', '${orgId}', 'Org P', 'openai', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || '${orgId}-p' || '-' || '${orgId}-ws', '${orgId}-ws', 'provider', '${orgId}-p');
    INSERT INTO "agent" ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id", "archived_at", "avatar_color")
      VALUES ('${orgId}-active', '${orgId}-ws', NULL, '${orgId}-p', 'Active', 'Helps', 'm', NULL, 0),
             ('${orgId}-archived', '${orgId}-ws', NULL, '${orgId}-p', 'Archived', 'Helps', 'm', now(), 0),
             ('${orgId}-shared', NULL, '${orgId}', '${orgId}-op', 'Shared', 'Helps', 'm', NULL, 0),
             ('${orgId}-shared-archived', NULL, '${orgId}', '${orgId}-op', 'Shared Archived', 'Helps', 'm', now(), 0);
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('${orgId}-t-active', '${orgId}-ws', '${orgId}-active', 'cron', 'Active', 'Go', '{}'),
             ('${orgId}-t-archived', '${orgId}-ws', '${orgId}-archived', 'cron', 'Archived', 'Go', '{}');
    INSERT INTO "trigger_run" ("id", "trigger_id", "status")
      VALUES ('${orgId}-run-active', '${orgId}-t-active', 'success'),
             ('${orgId}-run-archived', '${orgId}-t-archived', 'success');
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
      VALUES ('${orgId}-s-active', '${orgId}-ws', '${orgId}-active'),
             ('${orgId}-s-archived', '${orgId}-ws', '${orgId}-archived'),
             ('${orgId}-s-shared', '${orgId}-ws', '${orgId}-shared'),
             ('${orgId}-s-shared-archived', '${orgId}-ws', '${orgId}-shared-archived');
  `);

describe("archived Agents on the migrated schema", () => {
  it("deleting a Workspace removes its active and archived Agents, Sessions, Triggers and runs", async () => {
    await seedOrg("org-ws");

    const db = drizzle(pg);
    await db.transaction((tx) => deleteWorkspaceRows(tx as never, "org-ws-ws"));

    expect(await count("agent", `WHERE "organization_id" IS NULL`)).toBe(0);
    expect(await count("agent_session")).toBe(0);
    expect(await count("trigger")).toBe(0);
    expect(await count("trigger_run")).toBe(0);
  });

  it("deleting an Organization removes its shared Agents and every Workspace's records", async () => {
    await pg.exec(`DELETE FROM "organization" WHERE "id" = 'org-ws'`);
    await seedOrg("org-del");

    expect(await count("agent", `WHERE "organization_id" = 'org-del'`)).toBe(2);
    expect(await count("agent", `WHERE "workspace_id" = 'org-del-ws'`)).toBe(2);

    const db = drizzle(pg);
    await db.transaction((tx) =>
      deleteOrganizationRows(tx as never, "org-del"),
    );

    expect(await count("agent", `WHERE "organization_id" = 'org-del'`)).toBe(0);
    expect(await count("agent", `WHERE "workspace_id" = 'org-del-ws'`)).toBe(0);
    expect(
      await count("workspace", `WHERE "organization_id" = 'org-del'`),
    ).toBe(0);
    expect(await count("trigger")).toBe(0);
    expect(await count("trigger_run")).toBe(0);
    expect(await count("agent_session")).toBe(0);
  });

  it("deleting an Agent directly cascades to its Sessions", async () => {
    await seedOrg("org-agent");

    await pg.exec(`DELETE FROM "trigger"`);
    await pg.exec(
      `DELETE FROM "agent" WHERE "id" IN ('org-agent-active', 'org-agent-archived')`,
    );

    expect(await count("agent_session")).toBe(2);
    expect(
      await count(
        "agent_session",
        `WHERE "agent_id" IN ('org-agent-active', 'org-agent-archived')`,
      ),
    ).toBe(0);
  });
});
