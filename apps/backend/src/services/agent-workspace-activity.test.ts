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

const { holder } = vi.hoisted(() => ({
  holder: {
    db: undefined as ReturnType<typeof drizzle> | undefined,
    params: [] as unknown[][],
    queries: [] as { query: string; params: unknown[] }[],
  },
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

const { agentWorkspaceActivity } =
  await import("./agent-workspace-activity.ts");

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg, {
    logger: {
      logQuery(query, params) {
        holder.params.push(params);
        holder.queries.push({ query, params });
      },
    },
  });
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support'),
             ('ws-2', 'org-1', 'u1', 'Other');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'org-1', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || 'ws-1', 'ws-1', 'provider', 'p1');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('fresh', 'ws-1', 'p1', 'Fresh', 'Helps', 'm', 0),
             ('stale', 'ws-1', 'p1', 'Stale', 'Helps', 'm', 0),
             ('a2a-only', 'ws-1', 'p1', 'A2A', 'Helps', 'm', 0),
             ('trigger-only', 'ws-1', 'p1', 'Trigger', 'Helps', 'm', 0),
             ('no-sessions', 'ws-1', 'p1', 'Idle', 'Helps', 'm', 0),
             ('other-workspace', 'ws-2', 'p1', 'Elsewhere', 'Helps', 'm', 0);
    INSERT INTO "agent" ("id", "organization_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('shared', 'org-1', 'p1', 'Shared', 'Helps', 'm', 0);
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  holder.params = [];
  holder.queries = [];
  await pg.exec(`
    DELETE FROM "agent_session_message";
    DELETE FROM "agent_session";
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "status", "last_turn_at", "created_at", "run_heartbeat_at")
      VALUES
        ('fresh-interactive', 'ws-1', 'fresh', 'running', '2026-03-02 00:00:00', '2026-03-01 00:00:00', now()),
        ('fresh-a2a', 'ws-1', 'fresh', 'running', '2026-04-01 00:00:00', '2026-03-01 00:00:00', now()),
        ('stale-interactive', 'ws-1', 'stale', 'running', NULL, '2026-03-01 00:00:00', now() - interval '10 minutes'),
        ('running-a2a-only', 'ws-1', 'a2a-only', 'running', '2026-04-01 00:00:00', '2026-03-01 00:00:00', now());
    UPDATE "agent_session" SET "a2a_endpoint_id" = 'ep-1' WHERE "id" IN ('fresh-a2a', 'running-a2a-only');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('delegated-only', 'ws-1', 'p1', 'Delegated Only', 'Helps', 'm', 0)
      ON CONFLICT ("id") DO NOTHING;
  `);
});

describe("agentWorkspaceActivity on PostgreSQL", () => {
  it("returns real Dates and null for lastActiveAt, and detects fresh and stale runs", async () => {
    const activity = await agentWorkspaceActivity("ws-1");

    const fresh = activity.get("fresh");
    expect(fresh?.lastActiveAt).toBeInstanceOf(Date);
    expect((fresh?.lastActiveAt as Date).toISOString()).toBe(
      "2026-03-02T00:00:00.000Z",
    );
    expect(fresh?.isRunning).toBe(true);

    const stale = activity.get("stale");
    expect(stale?.lastActiveAt).toBeInstanceOf(Date);
    expect((stale?.lastActiveAt as Date).toISOString()).toBe(
      "2026-03-01T00:00:00.000Z",
    );
    expect(stale?.isRunning).toBe(false);

    expect(activity.get("a2a-only")).toEqual({
      lastActiveAt: null,
      isRunning: true,
    });
    expect(activity.has("no-sessions")).toBe(false);
  });

  it("ignores a delegated Session's last active time but counts its running state", async () => {
    await pg.exec(`
      INSERT INTO "agent_session"
        ("id", "workspace_id", "agent_id", "status", "last_turn_at", "created_at", "run_heartbeat_at")
      VALUES
        ('parent', 'ws-1', 'fresh', 'succeeded', '2026-05-01 00:00:00', '2026-05-01 00:00:00', now()),
        ('delegated-succeeded', 'ws-1', 'delegated-only', 'succeeded', '2026-05-02 00:00:00', '2026-05-01 00:00:00', now());
      UPDATE "agent_session"
      SET "parent_agent_session_id" = 'parent'
      WHERE "id" = 'delegated-succeeded';
    `);

    const succeeded = await agentWorkspaceActivity("ws-1");
    expect(succeeded.get("delegated-only")).toEqual({
      lastActiveAt: null,
      isRunning: false,
    });

    await pg.exec(`
      INSERT INTO "agent_session"
        ("id", "workspace_id", "agent_id", "status", "last_turn_at", "created_at", "run_heartbeat_at", "parent_agent_session_id")
      VALUES
        ('delegated-running', 'ws-1', 'delegated-only', 'running', '2026-05-03 00:00:00', '2026-05-01 00:00:00', now(), 'parent');
    `);

    const running = await agentWorkspaceActivity("ws-1");
    expect(running.get("delegated-only")).toEqual({
      lastActiveAt: null,
      isRunning: true,
    });
  });

  it("ignores a Trigger run's last active time but counts its running state", async () => {
    await pg.exec(`
      INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config", "next_run_at")
        VALUES ('t1', 'ws-1', 'trigger-only', 'cron', 'Once', 'Do it',
          '{"cronExpression":"0 * * * *","timezone":"UTC","isOneOff":true}', now());
      INSERT INTO "trigger_run" ("id", "trigger_id", "status")
        VALUES ('run-1', 't1', 'success'), ('run-2', 't1', 'running');
      INSERT INTO "agent_session"
        ("id", "workspace_id", "agent_id", "status", "last_turn_at", "created_at", "run_heartbeat_at", "trigger_run_id")
      VALUES
        ('trigger-succeeded', 'ws-1', 'trigger-only', 'succeeded', '2026-05-01 00:00:00', '2026-05-01 00:00:00', now(), 'run-1'),
        ('trigger-running', 'ws-1', 'trigger-only', 'running', '2026-05-02 00:00:00', '2026-05-01 00:00:00', now(), 'run-2');
    `);

    const activity = await agentWorkspaceActivity("ws-1");
    expect(activity.get("trigger-only")).toEqual({
      lastActiveAt: null,
      isRunning: true,
    });
  });

  it("includes a Shared Agent and ignores other Workspaces' Agents", async () => {
    await pg.exec(`
      INSERT INTO "agent_session"
        ("id", "workspace_id", "agent_id", "status", "last_turn_at", "created_at", "run_heartbeat_at")
      VALUES
        ('shared-own', 'ws-1', 'shared', 'succeeded', '2026-06-01 00:00:00', '2026-05-01 00:00:00', now());
    `);

    const activity = await agentWorkspaceActivity("ws-1");
    expect(activity.get("shared")).toEqual({
      lastActiveAt: new Date("2026-06-01T00:00:00.000Z"),
      isRunning: false,
    });
    expect(activity.has("other-workspace")).toBe(false);
  });

  it("builds no raw Date parameters for its query", async () => {
    await agentWorkspaceActivity("ws-1");
    const params = holder.params.flat();
    expect(params.length).toBeGreaterThan(0);
    expect(params.some((param) => param instanceof Date)).toBe(false);
    expect(
      params.every(
        (param) =>
          param === null ||
          ["string", "number", "boolean"].includes(typeof param),
      ),
    ).toBe(true);
  });

  it("reads last activity and running state through the new indexes", async () => {
    await pg.exec("SET enable_seqscan = off");
    try {
      await agentWorkspaceActivity("ws-1");
      const plans: string[] = [];
      for (const { query, params } of holder.queries) {
        const { rows } = await pg.query<{ "QUERY PLAN": string }>(
          `EXPLAIN ${query}`,
          params,
        );
        plans.push(rows.map((row) => row["QUERY PLAN"]).join("\n"));
      }
      const activityPlan = plans.find((plan) =>
        plan.includes("idx_agent_session_workspace_agent_last_active"),
      );
      expect(activityPlan).toMatch(
        /Limit[\s\S]*Index Scan using idx_agent_session_workspace_agent_last_active/,
      );
    } finally {
      await pg.exec("RESET enable_seqscan");
    }
  });
});
