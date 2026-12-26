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
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
}));
vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

const { retrieveMemorySnapshot } = await import("./memory-retrieval.ts");

let pg: PGlite;
beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  await pg.exec(`
    DELETE FROM "organization";
    DELETE FROM "provider";
    DELETE FROM "user";
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support'), ('ws-2', 'org-1', 'u1', 'Other');
    INSERT INTO "provider" ("id", "workspace_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'ws-1', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "agent" ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id")
      VALUES
        ('agent-1', 'ws-1', NULL, 'p1', 'Helper', 'Helps', 'm'),
        ('agent-2', 'ws-1', NULL, 'p1', 'Other', 'Other', 'm');
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('trig-1', 'ws-1', 'agent-1', 'cron', 'T', 'Go', '{}');
    INSERT INTO "trigger_run" ("id", "trigger_id") VALUES ('run-1', 'trig-1');
  `);
});

const session = async (
  id: string,
  overrides: {
    workspaceId?: string;
    agentId?: string;
    lastTurnAt?: string | null;
    triggerRunId?: string | null;
    a2aEndpointId?: string | null;
    recap?: string | null;
    recapUpdatedAt?: string;
  } = {},
) => {
  const {
    workspaceId = "ws-1",
    agentId = "agent-1",
    lastTurnAt = null,
    triggerRunId = null,
    a2aEndpointId = null,
    recap = `Recap of ${id}`,
    recapUpdatedAt = "2026-04-29T12:00:00Z",
  } = overrides;
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "last_turn_at", "trigger_run_id", "a2a_endpoint_id")
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, workspaceId, agentId, lastTurnAt, triggerRunId, a2aEndpointId],
  );
  if (recap !== null) {
    await pg.query(
      `INSERT INTO "agent_session_recap"
         ("agent_session_id", "recap", "covered_messages", "updated_at")
       VALUES ($1, $2, '[]', $3)`,
      [id, recap, recapUpdatedAt],
    );
  }
};

describe("retrieveMemorySnapshot on the migrated schema", () => {
  it("returns this Workspace's facts most recently updated first", async () => {
    await pg.exec(`
      INSERT INTO "user_fact" ("id", "workspace_id", "text", "author", "created_at", "updated_at") VALUES
        ('f-old', 'ws-1', 'Old fact', 'user', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
        ('f-new', 'ws-1', 'New fact', 'user', '2026-01-01T00:00:00Z', '2026-03-01T00:00:00Z'),
        ('f-tie-a', 'ws-1', 'Tie A', 'user', '2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z'),
        ('f-tie-b', 'ws-1', 'Tie B', 'user', '2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z'),
        ('f-other', 'ws-2', 'Other workspace fact', 'user', '2026-01-01T00:00:00Z', '2026-04-01T00:00:00Z');
    `);

    const snapshot = await retrieveMemorySnapshot({
      agentId: "agent-1",
      workspaceId: "ws-1",
    });

    expect(snapshot.facts).toEqual([
      { id: "f-new", text: "New fact" },
      { id: "f-tie-b", text: "Tie B" },
      { id: "f-tie-a", text: "Tie A" },
      { id: "f-old", text: "Old fact" },
    ]);
  });

  it("returns only the Agent's own Sessions in this Workspace, without Trigger runs or A2A Sessions", async () => {
    await session("mine");
    await session("other-agent", { agentId: "agent-2" });
    await session("other-workspace", { workspaceId: "ws-2" });
    await session("trigger-run", { triggerRunId: "run-1" });
    await session("a2a-session", { a2aEndpointId: "ep-1" });
    await session("no-recap", { recap: null });

    const snapshot = await retrieveMemorySnapshot({
      agentId: "agent-1",
      workspaceId: "ws-1",
    });

    expect(snapshot.recaps.map((recap) => recap.agentSessionId)).toEqual([
      "mine",
    ]);
  });

  it("excludes the current Session", async () => {
    await session("current", { lastTurnAt: "2026-05-03T12:00:00Z" });
    await session("earlier", { lastTurnAt: "2026-05-02T12:00:00Z" });

    const snapshot = await retrieveMemorySnapshot({
      agentId: "agent-1",
      workspaceId: "ws-1",
      excludeAgentSessionId: "current",
    });

    expect(snapshot.recaps.map((recap) => recap.agentSessionId)).toEqual([
      "earlier",
    ]);
  });

  it("returns the five most recently active Sessions newest first, with the recap date and text", async () => {
    for (let index = 1; index <= 7; index += 1) {
      await session(`s-${index}`, {
        lastTurnAt: `2026-04-0${index}T12:00:00Z`,
        recap: `Recap ${index}`,
        recapUpdatedAt: `2026-04-1${index}T08:00:00Z`,
      });
    }

    const snapshot = await retrieveMemorySnapshot({
      agentId: "agent-1",
      workspaceId: "ws-1",
    });

    expect(snapshot.recaps).toEqual([
      {
        agentSessionId: "s-7",
        date: "2026-04-07",
        text: "Recap 7",
      },
      {
        agentSessionId: "s-6",
        date: "2026-04-06",
        text: "Recap 6",
      },
      {
        agentSessionId: "s-5",
        date: "2026-04-05",
        text: "Recap 5",
      },
      {
        agentSessionId: "s-4",
        date: "2026-04-04",
        text: "Recap 4",
      },
      {
        agentSessionId: "s-3",
        date: "2026-04-03",
        text: "Recap 3",
      },
    ]);
  });

  it("keeps a Shared Agent's facts and recaps inside this Workspace only", async () => {
    await pg.exec(`
      INSERT INTO "agent" ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id")
        VALUES ('shared-agent', NULL, 'org-1', 'p1', 'Shared', 'Shared', 'm');
    `);
    await pg.exec(`
      INSERT INTO "workspace_agent_pin" ("workspace_id", "agent_id") VALUES
        ('ws-1', 'shared-agent'), ('ws-2', 'shared-agent');
    `);
    await pg.exec(`
      INSERT INTO "user_fact" ("id", "workspace_id", "text", "author") VALUES
        ('f-ws1', 'ws-1', 'WS1 fact', 'user'),
        ('f-ws2', 'ws-2', 'WS2 fact', 'user');
    `);
    await session("ws1-session", { agentId: "shared-agent" });
    await session("ws2-session", {
      agentId: "shared-agent",
      workspaceId: "ws-2",
    });

    const snapshot = await retrieveMemorySnapshot({
      agentId: "shared-agent",
      workspaceId: "ws-1",
    });

    expect(snapshot.facts).toEqual([{ id: "f-ws1", text: "WS1 fact" }]);
    expect(snapshot.recaps.map((recap) => recap.agentSessionId)).toEqual([
      "ws1-session",
    ]);
  });
});
