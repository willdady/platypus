import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import type { Tx } from "../index.ts";
import {
  applyMemoryLimitOnEnable,
  MEMORY_RECENT_SESSION_DAYS,
  MEMORY_RECENT_SESSION_LIMIT,
} from "./memory-session-limit.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

const ago = (days: number) => new Date(Date.now() - days * DAY_MS);

let pg: PGlite;
let db: ReturnType<typeof drizzle>;

beforeAll(async () => {
  pg = await migratedPglite();
  db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support'),
             ('ws-2', 'org-1', 'u1', 'Sales');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p-1', 'org-1', 'P1', 'OpenAI', 'k1', '[]', 'm'),
             ('p-2', 'org-1', 'P2', 'OpenAI', 'k2', '[]', 'm'),
             ('p-org', 'org-1', 'Org P', 'OpenAI', 'k3', '[]', 'm');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-1' || '-' || 'ws-1', 'ws-1', 'provider', 'p-1'),
             ('att-' || 'p-2' || '-' || 'ws-1', 'ws-1', 'provider', 'p-2');
    INSERT INTO "agent" ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('a-1', 'ws-1', NULL, 'p-1', 'Agent 1', 'Helps', 'm', 0),
             ('a-2', 'ws-1', NULL, 'p-1', 'Agent 2', 'Helps', 'm', 0),
             ('a-shared', NULL, 'org-1', 'p-org', 'Shared', 'Helps', 'm', 0);
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('t-1', 'ws-1', 'a-1', 'cron', 'Digest', 'Summarise', '{}');
    INSERT INTO "trigger_run" ("id", "trigger_id", "status") VALUES ('run-1', 't-1', 'success');
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  await pg.exec(`
    DELETE FROM "agent_session_message";
    DELETE FROM "agent_session";
    UPDATE "workspace" SET "memory_extraction_provider_id" = NULL;
  `);
});

type SeedSession = {
  id: string;
  workspaceId?: string;
  agentId?: string;
  activeAt: number;
  createdAt?: number;
  lastTurnAt?: number | null;
  lastMemoryProcessedAt?: number | null;
  triggerRunId?: string;
  a2aEndpointId?: string;
  parentAgentSessionId?: string;
};

const seedSession = async (session: SeedSession) => {
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "trigger_run_id", "a2a_endpoint_id",
        "parent_agent_session_id",
        "last_turn_at", "created_at", "last_memory_processed_at")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      session.id,
      session.workspaceId ?? "ws-1",
      session.agentId ?? "a-1",
      session.triggerRunId ?? null,
      session.a2aEndpointId ?? null,
      session.parentAgentSessionId ?? null,
      session.lastTurnAt === null
        ? null
        : ago(session.lastTurnAt ?? session.activeAt),
      ago(session.createdAt ?? 20),
      session.lastMemoryProcessedAt === undefined ||
      session.lastMemoryProcessedAt === null
        ? null
        : ago(session.lastMemoryProcessedAt),
    ],
  );
};

const seedMessage = async (
  agentSessionId: string,
  id = `${agentSessionId}-message`,
  createdAt = ago(1),
) => {
  await pg.query(
    `INSERT INTO "agent_session_message"
       ("agent_session_id", "id", "role", "parts", "created_at", "memory_excluded")
     VALUES ($1, $2, 'user', '[]', $3, false)`,
    [agentSessionId, id, createdAt],
  );
};

const excluded = async () =>
  Object.fromEntries(
    (
      await pg.query<{ id: string; memory_excluded: boolean }>(
        `SELECT "id", "memory_excluded" FROM "agent_session_message"`,
      )
    ).rows.map((row) => [row.id, row.memory_excluded]),
  );

const apply = (next: string | null | undefined, workspaceId = "ws-1") =>
  applyMemoryLimitOnEnable(db as unknown as Tx, workspaceId, next);

describe("applyMemoryLimitOnEnable", () => {
  it("marks every message of Sessions outside this Workspace's limit", async () => {
    const recent = Array.from(
      { length: MEMORY_RECENT_SESSION_LIMIT },
      (_, i) => `recent-${i + 1}`,
    );
    for (const [index, id] of recent.entries()) {
      await seedSession({
        id,
        activeAt: index + 1,
        createdAt: index + 1 === 5 ? index + 1 : 20,
        lastTurnAt: index + 1 === 5 ? null : index + 1,
      });
      await seedMessage(id);
    }
    const outside = [
      { id: "sixth", activeAt: 6 },
      { id: "old", activeAt: MEMORY_RECENT_SESSION_DAYS + 1, createdAt: 40 },
      { id: "trigger", activeAt: 0.01, triggerRunId: "run-1" },
      { id: "a2a", activeAt: 0.01, a2aEndpointId: "ep-1" },
      {
        id: "delegated",
        activeAt: 0.01,
        parentAgentSessionId: "recent-1",
      },
    ];
    for (const session of outside) {
      await seedSession(session);
      await seedMessage(session.id);
    }
    await seedSession({ id: "other-agent", agentId: "a-2", activeAt: 0.5 });
    await seedMessage("other-agent");
    await seedSession({
      id: "other-workspace",
      workspaceId: "ws-2",
      agentId: "a-shared",
      activeAt: 0.5,
    });
    await seedMessage("other-workspace");

    await apply("p-1");

    const marks = await excluded();
    for (const id of [...recent, "other-agent", "other-workspace"]) {
      expect(marks[`${id}-message`]).toBe(false);
    }
    for (const { id } of outside) {
      expect(marks[`${id}-message`]).toBe(true);
    }
  });

  it("marks only messages created after lastMemoryProcessedAt", async () => {
    await seedSession({
      id: "old-read",
      activeAt: 40,
      lastMemoryProcessedAt: 10,
    });
    await seedMessage("old-read", "before", ago(11));
    await seedMessage("old-read", "just-before", ago(10.5));
    await seedMessage("old-read", "after", ago(9));
    await seedSession({ id: "old-never-read", activeAt: 40 });
    await seedMessage("old-never-read", "never", ago(41));
    await seedSession({
      id: "recent",
      activeAt: 1,
      lastMemoryProcessedAt: 10,
    });
    await seedMessage("recent", "recent-after", ago(9));

    await apply("p-1");

    expect(await excluded()).toEqual({
      before: false,
      "just-before": false,
      after: true,
      never: true,
      "recent-after": false,
    });
  });

  it("marks nothing when the Provider changes while Memory is on", async () => {
    await pg.exec(
      `UPDATE "workspace" SET "memory_extraction_provider_id" = 'p-1' WHERE "id" = 'ws-1'`,
    );
    await seedSession({ id: "old", activeAt: 40 });
    await seedMessage("old");

    await apply("p-2");

    expect((await excluded())["old-message"]).toBe(false);
  });

  it("does nothing when Memory is off or the setting is left out", async () => {
    await seedSession({ id: "old", activeAt: 40 });
    await seedMessage("old");

    await apply(null);
    await apply(undefined);

    expect((await excluded())["old-message"]).toBe(false);
  });

  it("leaves messages the job already read unmarked when turned off and on again", async () => {
    await pg.exec(
      `UPDATE "workspace" SET "memory_extraction_provider_id" = 'p-1' WHERE "id" = 'ws-1'`,
    );
    await seedSession({
      id: "old",
      activeAt: 40,
      lastMemoryProcessedAt: 10,
    });
    await seedMessage("old", "read", ago(11));
    await seedMessage("old", "unread", ago(9));

    await pg.exec(
      `UPDATE "workspace" SET "memory_extraction_provider_id" = NULL WHERE "id" = 'ws-1'`,
    );
    await apply("p-1");

    expect(await excluded()).toEqual({ read: false, unread: true });
  });
});
