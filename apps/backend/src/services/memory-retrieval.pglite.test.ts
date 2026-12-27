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

const { holder, queries } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  queries: [] as { query: string; params: unknown[] }[],
}));
vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

const {
  retrieveMemorySnapshot,
  findPreviousAgentSession,
  retrieveSessionRecapExcerpt,
  renderMemorySnapshot,
} = await import("./memory-retrieval.ts");

let pg: PGlite;
beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg, {
    logger: {
      logQuery(query, params) {
        queries.push({ query, params });
      },
    },
  });
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  queries.length = 0;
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
    parentAgentSessionId?: string | null;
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
    parentAgentSessionId = null,
    recap = `Recap of ${id}`,
    recapUpdatedAt = "2026-04-29T12:00:00Z",
  } = overrides;
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "last_turn_at", "trigger_run_id", "a2a_endpoint_id",
        "parent_agent_session_id")
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      workspaceId,
      agentId,
      lastTurnAt,
      triggerRunId,
      a2aEndpointId,
      parentAgentSessionId,
    ],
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
    await session("delegated", { parentAgentSessionId: "mine" });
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

  it("finds the Agent's most recently active own Session in the Workspace", async () => {
    await pg.exec(`
      INSERT INTO "a2a_endpoint"
        ("id", "workspace_id", "agent_id", "name", "description")
        VALUES ('ep-1', 'ws-1', 'agent-1', 'Endpoint', 'Helps');
    `);
    await session("older", { lastTurnAt: "2026-04-01T12:00:00Z" });
    await session("newer", { lastTurnAt: "2026-05-01T12:00:00Z" });
    await session("trigger-run", {
      lastTurnAt: "2026-06-01T12:00:00Z",
      triggerRunId: "run-1",
    });
    await session("a2a-session", {
      lastTurnAt: "2026-06-01T12:00:00Z",
      a2aEndpointId: "ep-1",
    });
    await session("delegated", {
      lastTurnAt: "2026-07-02T12:00:00Z",
      parentAgentSessionId: "newer",
    });
    await session("other-agent", {
      lastTurnAt: "2026-06-01T12:00:00Z",
      agentId: "agent-2",
    });
    await session("other-workspace", {
      lastTurnAt: "2026-06-01T12:00:00Z",
      workspaceId: "ws-2",
    });
    await session("current", { lastTurnAt: "2026-07-01T12:00:00Z" });

    const previous = await findPreviousAgentSession({
      agentId: "agent-1",
      workspaceId: "ws-1",
      excludeAgentSessionId: "current",
    });

    expect(previous?.id).toBe("newer");
  });

  it("builds an excerpt from readable messages on the Active path only", async () => {
    await pg.exec(`
      INSERT INTO "agent_session"
        ("id", "workspace_id", "agent_id", "last_turn_at")
        VALUES ('prev', 'ws-1', 'agent-1', '2026-05-03T12:00:00Z');
      INSERT INTO "agent_session_message"
        ("agent_session_id", "id", "parent_id", "role", "parts", "memory_excluded", "deleted_at")
      VALUES
        ('prev', 'm1', NULL, 'user', '[{"type":"text","text":"first question"}]'::jsonb, false, NULL),
        ('prev', 'm2', 'm1', 'assistant', '[{"type":"text","text":"EXCLUDED ANSWER"}]'::jsonb, true, NULL),
        ('prev', 'm3', 'm2', 'user', '[{"type":"text","text":"DELETED QUESTION"}]'::jsonb, false, now()),
        ('prev', 'm4', 'm3', 'assistant', '[{"type":"text","text":"last answer"}]'::jsonb, false, NULL),
        ('prev', 'm5', 'm1', 'assistant', '[{"type":"text","text":"OTHER BRANCH"}]'::jsonb, false, NULL);
      UPDATE "agent_session" SET "active_leaf_id" = 'm4' WHERE "id" = 'prev';
    `);

    const excerpt = await retrieveSessionRecapExcerpt({
      id: "prev",
      activeLeafId: "m4",
      lastTurnAt: new Date("2026-05-03T12:00:00Z"),
      createdAt: new Date("2026-05-01T12:00:00Z"),
    });

    expect(excerpt).toEqual({
      agentSessionId: "prev",
      date: "2026-05-03",
      text: "user: first question\n\nassistant: last answer",
      excerpt: true,
    });
    expect(renderMemorySnapshot({ facts: [], recaps: [excerpt!] })).toContain(
      "excerpt from the end of that Session",
    );
  });

  it("takes the last 2,000 characters at a message boundary when possible", async () => {
    const earlier = "a".repeat(1_000);
    const latest = "b".repeat(1_000);
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id")
       VALUES ('prev', 'ws-1', 'agent-1')`,
    );
    await pg.query(
      `INSERT INTO "agent_session_message"
         ("agent_session_id", "id", "parent_id", "role", "parts")
       VALUES
         ('prev', 'm1', NULL, 'user', $1::jsonb),
         ('prev', 'm2', 'm1', 'user', $2::jsonb),
         ('prev', 'm3', 'm2', 'assistant', $3::jsonb)`,
      [
        JSON.stringify([{ type: "text", text: earlier }]),
        JSON.stringify([{ type: "text", text: earlier }]),
        JSON.stringify([{ type: "text", text: latest }]),
      ],
    );
    await pg.query(
      `UPDATE "agent_session" SET "active_leaf_id" = 'm3' WHERE "id" = 'prev'`,
    );

    const excerpt = await retrieveSessionRecapExcerpt({
      id: "prev",
      activeLeafId: "m3",
      lastTurnAt: null,
      createdAt: new Date("2026-05-01T12:00:00Z"),
    });

    expect(excerpt?.text).toBe(`assistant: ${latest}`);
    expect(excerpt?.text.length).toBeLessThanOrEqual(2_000);
  });

  it("gives no excerpt when every message is excluded", async () => {
    await pg.exec(`
      INSERT INTO "agent_session"
        ("id", "workspace_id", "agent_id")
        VALUES ('prev', 'ws-1', 'agent-1');
      INSERT INTO "agent_session_message"
        ("agent_session_id", "id", "parent_id", "role", "parts", "memory_excluded")
      VALUES
        ('prev', 'm1', NULL, 'user', '[{"type":"text","text":"secret"}]'::jsonb, true),
        ('prev', 'm2', 'm1', 'assistant', '[{"type":"text","text":"secret reply"}]'::jsonb, true);
      UPDATE "agent_session" SET "active_leaf_id" = 'm2' WHERE "id" = 'prev';
    `);

    expect(
      await retrieveSessionRecapExcerpt({
        id: "prev",
        activeLeafId: "m2",
        lastTurnAt: null,
        createdAt: new Date("2026-05-01T12:00:00Z"),
      }),
    ).toBeNull();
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
  it("keeps a long Session's excerpt the same while loading only slices from its end", async () => {
    await pg.exec(`
      INSERT INTO "agent_session"
        ("id", "workspace_id", "agent_id", "last_turn_at")
        VALUES ('prev', 'ws-1', 'agent-1', '2026-05-03T12:00:00Z');
      INSERT INTO "agent_session_message"
        ("agent_session_id", "id", "parent_id", "role", "parts", "created_at")
      SELECT
        'prev',
        'm' || lpad(i::text, 4, '0'),
        CASE
          WHEN i = 0 THEN NULL
          ELSE 'm' || lpad((i - 1)::text, 4, '0')
        END,
        'user',
        jsonb_build_array(
          jsonb_build_object(
            'type', 'text',
            'text', lpad(i::text, 4, '0') || '-' || repeat('x', 95)
          )
        ),
        timestamptz '2026-05-01T00:00:00Z' + make_interval(secs => i)
      FROM generate_series(0, 499) AS i;
      UPDATE "agent_session" SET "active_leaf_id" = 'm0499' WHERE "id" = 'prev';
    `);
    queries.length = 0;

    const excerpt = await retrieveSessionRecapExcerpt({
      id: "prev",
      activeLeafId: "m0499",
      lastTurnAt: new Date("2026-05-03T12:00:00Z"),
      createdAt: new Date("2026-05-01T12:00:00Z"),
    });

    const lines = Array.from(
      { length: 18 },
      (_, offset) =>
        `user: ${String(482 + offset).padStart(4, "0")}-${"x".repeat(95)}`,
    );
    expect(excerpt).toEqual({
      agentSessionId: "prev",
      date: "2026-05-03",
      text: lines.join("\n\n"),
      excerpt: true,
    });

    const partsQueries = queries.filter((row) => row.query.includes('"parts"'));
    expect(partsQueries.length).toBeGreaterThan(0);
    for (const { params } of partsQueries) {
      expect(params.length - 1).toBeLessThanOrEqual(50);
    }
    const flagQueries = queries.filter((row) =>
      row.query.includes('"memory_excluded"'),
    );
    expect(flagQueries.length).toBeGreaterThan(0);
    for (const { query, params } of flagQueries) {
      expect(query.toLowerCase()).toContain('"id" in');
      expect(params.length).toBeGreaterThan(1);
      expect(params.length - 1).toBeLessThanOrEqual(50);
    }
  });

  it("reads memoryExcluded for each loaded slice and skips an excluded tail", async () => {
    await pg.exec(`
      INSERT INTO "agent_session"
        ("id", "workspace_id", "agent_id")
        VALUES ('prev', 'ws-1', 'agent-1');
      INSERT INTO "agent_session_message"
        ("agent_session_id", "id", "parent_id", "role", "parts", "memory_excluded", "created_at")
      SELECT
        'prev',
        'm' || lpad(i::text, 4, '0'),
        CASE
          WHEN i = 0 THEN NULL
          ELSE 'm' || lpad((i - 1)::text, 4, '0')
        END,
        'user',
        jsonb_build_array(
          jsonb_build_object(
            'type', 'text',
            'text', lpad(i::text, 4, '0') || '-' || repeat('x', 95)
          )
        ),
        i >= 275,
        timestamptz '2026-05-01T00:00:00Z' + make_interval(secs => i)
      FROM generate_series(0, 299) AS i;
      UPDATE "agent_session" SET "active_leaf_id" = 'm0299' WHERE "id" = 'prev';
    `);
    queries.length = 0;

    const excerpt = await retrieveSessionRecapExcerpt({
      id: "prev",
      activeLeafId: "m0299",
      lastTurnAt: null,
      createdAt: new Date("2026-05-01T12:00:00Z"),
    });

    const lines = Array.from(
      { length: 18 },
      (_, offset) =>
        `user: ${String(257 + offset).padStart(4, "0")}-${"x".repeat(95)}`,
    );
    expect(excerpt?.text).toBe(lines.join("\n\n"));

    const partsQueries = queries.filter((row) => row.query.includes('"parts"'));
    expect(
      partsQueries.reduce((total, row) => total + row.params.length - 1, 0),
    ).toBeLessThan(300);
    const flagQueries = queries.filter((row) =>
      row.query.includes('"memory_excluded"'),
    );
    expect(flagQueries.length).toBeGreaterThan(1);
    for (const { query, params } of flagQueries) {
      expect(query.toLowerCase()).toContain('"id" in');
      expect(params.length).toBeGreaterThan(1);
      expect(params.length - 1).toBeLessThanOrEqual(50);
    }
  });

  it("shows steering in an excerpt as the User's words, in place", async () => {
    await pg.exec(`
      INSERT INTO "agent_session"
        ("id", "workspace_id", "agent_id", "last_turn_at")
        VALUES ('prev', 'ws-1', 'agent-1', '2026-05-03T12:00:00Z');
      INSERT INTO "agent_session_message"
        ("agent_session_id", "id", "parent_id", "role", "parts", "memory_excluded", "deleted_at")
      VALUES
        ('prev', 'm1', NULL, 'user', '[{"type":"text","text":"first question"}]'::jsonb, false, NULL),
        ('prev', 'm2', 'm1', 'assistant', '[{"type":"text","text":"before steer"},{"type":"steering-message","id":"entry-1","parts":[{"type":"text","text":"steer words"}]},{"type":"text","text":"after steer"}]'::jsonb, false, NULL),
        ('prev', 'm3', 'm2', 'assistant', '[{"type":"text","text":"excluded"},{"type":"steering-message","id":"entry-2","parts":[{"type":"text","text":"EXCLUDED STEERING"}]}]'::jsonb, true, NULL);
      UPDATE "agent_session" SET "active_leaf_id" = 'm3' WHERE "id" = 'prev';
    `);

    const excerpt = await retrieveSessionRecapExcerpt({
      id: "prev",
      activeLeafId: "m3",
      lastTurnAt: new Date("2026-05-03T12:00:00Z"),
      createdAt: new Date("2026-05-01T12:00:00Z"),
    });

    expect(excerpt).toEqual({
      agentSessionId: "prev",
      date: "2026-05-03",
      text:
        "user: first question\n\n" +
        "assistant: before steer\n\n" +
        "user: steer words\n\n" +
        "assistant: after steer",
      excerpt: true,
    });
  });

  it("shows a task result in an excerpt as the Agent's result, in place", async () => {
    await pg.exec(`
      INSERT INTO "agent_session"
        ("id", "workspace_id", "agent_id", "last_turn_at")
        VALUES ('prev', 'ws-1', 'agent-1', '2026-05-03T12:00:00Z');
      INSERT INTO "agent_session_message"
        ("agent_session_id", "id", "parent_id", "role", "parts", "memory_excluded", "deleted_at")
      VALUES
        ('prev', 'm1', NULL, 'user', '[{"type":"text","text":"first question"}]'::jsonb, false, NULL),
        ('prev', 'm2', 'm1', 'assistant', '[{"type":"text","text":"before result"},{"type":"data-task-result","id":"task_result_child-1","data":{"agentSessionId":"child-1","agentName":"Child","outcome":"succeeded","text":"found it"}},{"type":"text","text":"after result"}]'::jsonb, false, NULL);
      UPDATE "agent_session" SET "active_leaf_id" = 'm2' WHERE "id" = 'prev';
    `);

    const excerpt = await retrieveSessionRecapExcerpt({
      id: "prev",
      activeLeafId: "m2",
      lastTurnAt: new Date("2026-05-03T12:00:00Z"),
      createdAt: new Date("2026-05-01T12:00:00Z"),
    });

    expect(excerpt).toEqual({
      agentSessionId: "prev",
      date: "2026-05-03",
      text:
        "user: first question\n\n" +
        "assistant: before result\n\n" +
        'assistant: Result from Agent "Child" (succeeded): found it\n\n' +
        "assistant: after result",
      excerpt: true,
    });
  });
});
