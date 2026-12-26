import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0132_perpetual_purifiers";

let pg: PGlite;
let rowsBefore: Record<string, unknown>[];

beforeAll(async () => {
  pg = await migratedPglite(MIGRATION);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "workspace_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'ws-1', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-1', 'ws-1', 'p1', 'Helper', 'Helps', 'm');
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('t1', 'ws-1', 'agent-1', 'cron', 'Digest', 'Summarise', '{}');
    INSERT INTO "trigger_run" ("id", "trigger_id", "status")
      VALUES ('run-1', 't1', 'success');
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
      VALUES ('own', 'ws-1', 'agent-1');
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "trigger_run_id")
      VALUES ('run-1', 'ws-1', 'agent-1', 'run-1');
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "a2a_endpoint_id", "a2a_client_name")
      VALUES ('a2a', 'ws-1', 'agent-1', 'ep-1', 'Client');
  `);
  rowsBefore = (
    await pg.query<Record<string, unknown>>(
      `SELECT * FROM "agent_session" ORDER BY "id"`,
    )
  ).rows;
  await applyMigration(pg, MIGRATION);
}, 120_000);

afterAll(() => pg.close());

const count = async (table: string) =>
  (await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}"`))
    .rows[0].n;

const insertDelegated = (
  id: string,
  parentAgentSessionId: string,
  overrides: Record<string, unknown> = {},
) =>
  pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "parent_agent_session_id", "trigger_run_id", "a2a_endpoint_id")
     VALUES ($1, 'ws-1', 'agent-1', $2, $3, $4)`,
    [
      id,
      parentAgentSessionId,
      overrides.triggerRunId ?? null,
      overrides.a2aEndpointId ?? null,
    ],
  );

describe(MIGRATION, () => {
  it("adds a nullable parent_agent_session_id and changes no existing row", async () => {
    const rowsAfter = (
      await pg.query<Record<string, unknown>>(
        `SELECT * FROM "agent_session" ORDER BY "id"`,
      )
    ).rows;
    expect(
      rowsAfter.map((row) => {
        const { parent_agent_session_id: parent, ...rest } = row;
        expect(parent).toBeNull();
        return rest;
      }),
    ).toEqual(rowsBefore);
  });

  it("refuses a Session with two or three bindings set", async () => {
    for (const columns of [
      ["trigger_run_id", "a2a_endpoint_id"],
      ["parent_agent_session_id", "a2a_endpoint_id"],
      ["parent_agent_session_id", "trigger_run_id"],
      ["parent_agent_session_id", "trigger_run_id", "a2a_endpoint_id"],
    ] as const) {
      const values: Record<string, string> = {
        parent_agent_session_id: "own",
        trigger_run_id: "run-1",
        a2a_endpoint_id: "ep-1",
      };
      const names = ["id", "workspace_id", "agent_id", ...columns];
      const params = [
        `conflict-${columns.join("-")}`,
        "ws-1",
        "agent-1",
        ...columns.map((column) => values[column] ?? ""),
      ];
      await expect(
        pg.query(
          `INSERT INTO "agent_session" (${names.map((name) => `"${name}"`).join(", ")})
           VALUES (${params.map((_, index) => `$${index + 1}`).join(", ")})`,
          params,
        ),
      ).rejects.toThrow(/agent_session_one_binding/);
    }
  });

  it("deletes the delegated Session with its parent Session", async () => {
    await insertDelegated("child-of-own", "own");
    await pg.exec(`DELETE FROM "agent_session" WHERE "id" = 'own'`);
    expect(await count("agent_session")).toBe(2);
    expect(
      (
        await pg.query(
          `SELECT 1 FROM "agent_session" WHERE "id" = 'child-of-own'`,
        )
      ).rows,
    ).toEqual([]);
  });

  it("deletes a Trigger run's delegated Session when the run is deleted", async () => {
    await insertDelegated("child-of-run", "run-1");
    await pg.exec(`DELETE FROM "trigger_run" WHERE "id" = 'run-1'`);
    const remaining = await pg.query<{ id: string }>(
      `SELECT "id" FROM "agent_session" ORDER BY "id"`,
    );
    expect(remaining.rows.map((row) => row.id)).not.toContain("child-of-run");
    expect(remaining.rows.map((row) => row.id)).not.toContain("run-1");
  });

  it("deletes a delegated Session with its Workspace", async () => {
    await pg.exec(`
      INSERT INTO "organization" ("id", "name") VALUES ('org-ws', 'Workspace Org');
      INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
        VALUES ('ws-child', 'org-ws', 'u1', 'Child');
      INSERT INTO "provider" ("id", "workspace_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
        VALUES ('p-ws', 'ws-child', 'P', 'openai', 'k', 'm', '[]');
      INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id")
        VALUES ('agent-ws', 'ws-child', 'p-ws', 'Child Agent', 'Helps', 'm');
      INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
        VALUES ('parent-ws', 'ws-child', 'agent-ws');
      INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "parent_agent_session_id")
        VALUES ('child-ws', 'ws-child', 'agent-ws', 'parent-ws');
      DELETE FROM "workspace" WHERE "id" = 'ws-child';
    `);
    expect(
      (
        await pg.query(
          `SELECT 1 FROM "agent_session" WHERE "id" IN ('parent-ws', 'child-ws')`,
        )
      ).rows,
    ).toEqual([]);
  });

  it("deletes a delegated Session with its Organization", async () => {
    await pg.exec(`
      INSERT INTO "organization" ("id", "name") VALUES ('org-delete', 'Delete Org');
      INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
        VALUES ('ws-org-delete', 'org-delete', 'u1', 'Org Workspace');
      INSERT INTO "provider" ("id", "workspace_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
        VALUES ('p-org', 'ws-org-delete', 'P', 'openai', 'k', 'm', '[]');
      INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id")
        VALUES ('agent-org', 'ws-org-delete', 'p-org', 'Org Agent', 'Helps', 'm');
      INSERT INTO "agent_session" ("id", "workspace_id", "agent_id")
        VALUES ('parent-org', 'ws-org-delete', 'agent-org');
      INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "parent_agent_session_id")
        VALUES ('child-org', 'ws-org-delete', 'agent-org', 'parent-org');
      DELETE FROM "organization" WHERE "id" = 'org-delete';
    `);
    expect(
      (
        await pg.query(
          `SELECT 1 FROM "agent_session" WHERE "id" IN ('parent-org', 'child-org')`,
        )
      ).rows,
    ).toEqual([]);
  });
});
