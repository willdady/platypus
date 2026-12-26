import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

const MIGRATION = "0116_v5_upgrade";

let pg: PGlite;

const at = (daysAgo: number) =>
  new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);

type SeedSession = {
  id: string;
  workspaceId: string;
  agentId: string;
  activeAt?: number;
  createdAt?: number;
  lastTurnAt?: number | null;
  triggerRunId?: string;
  a2aEndpointId?: string;
};

const seedSession = async (session: SeedSession) => {
  await pg.query(
    `INSERT INTO "chat"
       ("id", "title", "workspace_id", "agent_id", "trigger_run_id", "a2a_endpoint_id", "last_turn_at", "created_at")
     VALUES ($1, 'Chat', $2, $3, $4, $5, $6, $7)`,
    [
      session.id,
      session.workspaceId,
      session.agentId,
      session.triggerRunId ?? null,
      session.a2aEndpointId ?? null,
      session.lastTurnAt === null
        ? null
        : at(session.lastTurnAt ?? session.activeAt ?? 1),
      at(session.createdAt ?? session.activeAt ?? 10),
    ],
  );
  await pg.query(
    `INSERT INTO "chat_message" ("chat_id", "id", "role", "parts", "created_at")
     VALUES ($1, $2, 'user', '[]', $3)`,
    [session.id, `${session.id}-msg`, at(session.createdAt ?? 10)],
  );
};

beforeAll(async () => {
  pg = await migratedPglite(MIGRATION);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support'),
             ('ws-2', 'org-1', 'u1', 'Sales');
    INSERT INTO "provider" ("id", "workspace_id", "name", "provider_type", "api_key", "task_model_id", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'ws-1', 'P', 'openai', 'k', 'm', 'm', '[]');
    INSERT INTO "agent" ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-a', 'ws-1', NULL, 'p1', 'A', 'Helps', 'm'),
             ('agent-b', 'ws-1', NULL, 'p1', 'B', 'Helps', 'm'),
             ('agent-shared', NULL, 'org-1', 'p1', 'Shared', 'Helps', 'm');
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('t1', 'ws-1', 'agent-a', 'cron', 'Digest', 'Summarise', '{}');
    INSERT INTO "trigger_run" ("id", "trigger_id", "status") VALUES ('run-1', 't1', 'success');
  `);

  // why: Agent A has five recent own Sessions, then a sixth that falls outside.
  for (const [index, activeAt] of [
    [1, 1],
    [2, 2],
    [3, 3],
    [4, 4],
    [5, 5],
  ] as const) {
    await seedSession({
      id: `a${index}`,
      workspaceId: "ws-1",
      agentId: "agent-a",
      activeAt,
      createdAt: index === 5 ? 5 : 10,
      lastTurnAt: index === 5 ? null : activeAt,
    });
  }
  await seedSession({
    id: "a6",
    workspaceId: "ws-1",
    agentId: "agent-a",
    activeAt: 6,
    createdAt: 10,
    lastTurnAt: 6,
  });
  await seedSession({
    id: "a-old",
    workspaceId: "ws-1",
    agentId: "agent-a",
    activeAt: 31,
    createdAt: 40,
    lastTurnAt: 31,
  });
  await seedSession({
    id: "a-trigger",
    workspaceId: "ws-1",
    agentId: "agent-a",
    activeAt: 0.01,
    triggerRunId: "run-1",
  });
  await seedSession({
    id: "a-a2a",
    workspaceId: "ws-1",
    agentId: "agent-a",
    activeAt: 0.01,
    a2aEndpointId: "ep-1",
  });

  // why: a second Agent in the same Workspace gets its own limit.
  await seedSession({
    id: "b1",
    workspaceId: "ws-1",
    agentId: "agent-b",
    activeAt: 1,
  });
  await seedSession({
    id: "b-old",
    workspaceId: "ws-1",
    agentId: "agent-b",
    activeAt: 31,
    createdAt: 40,
    lastTurnAt: 31,
  });

  // why: one Shared Agent's Sessions count separately in each Workspace.
  for (const workspaceId of ["ws-1", "ws-2"]) {
    for (const index of [1, 2, 3, 4, 5, 6]) {
      await seedSession({
        id: `${workspaceId}-shared-${index}`,
        workspaceId,
        agentId: "agent-shared",
        activeAt: index,
        createdAt: 20,
        lastTurnAt: index,
      });
    }
  }

  await applyMigration(pg, MIGRATION);
}, 120_000);

afterAll(() => pg.close());

const excluded = async () =>
  Object.fromEntries(
    (
      await pg.query<{ id: string; memory_excluded: boolean }>(
        `SELECT "id", "memory_excluded" FROM "agent_session_message" ORDER BY "id"`,
      )
    ).rows.map((row) => [row.id, row.memory_excluded]),
  );

describe(MIGRATION, () => {
  it("keeps only the five most recently active own Sessions per Agent and Workspace", async () => {
    expect(await excluded()).toMatchObject({
      "a1-msg": false,
      "a2-msg": false,
      "a3-msg": false,
      "a4-msg": false,
      "a5-msg": false,
      "a6-msg": true,
      "a-old-msg": true,
      "b1-msg": false,
      "b-old-msg": true,
      "ws-1-shared-1-msg": false,
      "ws-1-shared-2-msg": false,
      "ws-1-shared-3-msg": false,
      "ws-1-shared-4-msg": false,
      "ws-1-shared-5-msg": false,
      "ws-1-shared-6-msg": true,
      "ws-2-shared-1-msg": false,
      "ws-2-shared-2-msg": false,
      "ws-2-shared-3-msg": false,
      "ws-2-shared-4-msg": false,
      "ws-2-shared-5-msg": false,
      "ws-2-shared-6-msg": true,
    });
  });

  it("excludes every Trigger run and A2A Session", async () => {
    expect(await excluded()).toMatchObject({
      "a-trigger-msg": true,
      "a-a2a-msg": true,
    });
  });

  it("leaves messages inserted after the upgrade unexcluded", async () => {
    await pg.query(
      `INSERT INTO "agent_session_message" ("agent_session_id", "id", "role", "parts", "created_at")
       VALUES ('a6', 'a6-new', 'user', '[]', now())`,
    );
    expect((await excluded())["a6-new"]).toBe(false);
  });
});
