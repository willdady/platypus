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
import { AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES } from "@platypus/schemas";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { callOkTool, callTool, expectOk } from "../test-utils.ts";
import { capToolResult } from "../services/tool-result.ts";
import {
  createDelegatedTaskTools,
  type CreateDelegatedTaskToolsArgs,
} from "./delegated-tasks.ts";

const { holder } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme'), ('org-2', 'Other');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support'),
             ('ws-2', 'org-2', 'u1', 'Elsewhere');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p-1', 'org-1', 'Primary', 'OpenAI', 'k1', '[]', 'gpt-4o-mini'),
             ('p-2', 'org-2', 'Other', 'OpenAI', 'k2', '[]', 'gpt-4o-mini');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-1' || '-' || 'ws-1', 'ws-1', 'provider', 'p-1'),
             ('att-' || 'p-2' || '-' || 'ws-2', 'ws-2', 'provider', 'p-2');
    INSERT INTO "agent"
      ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('parent-agent', 'ws-1', NULL, 'p-1', 'Parent Agent', 'Coordinates', 'model-x', 0),
             ('child-agent', 'ws-1', NULL, 'p-1', 'Researcher', 'Looks things up', 'model-x', 0),
             ('other-agent', 'ws-1', NULL, 'p-1', 'Other Agent', 'Does other work', 'model-x', 0),
             ('ws2-parent-agent', 'ws-2', NULL, 'p-2', 'Elsewhere Agent', 'Coordinates there', 'model-x', 0);
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('tr-1', 'ws-1', 'parent-agent', 'cron', 'Nightly', 'Go', '{}');
    INSERT INTO "trigger_run" ("id", "trigger_id", "status")
      VALUES ('trig-run-1', 'tr-1', 'success');
  `);
}, 60_000);

afterAll(() => pg.close());

type SessionSeed = {
  id: string;
  workspaceId?: string;
  agentId?: string;
  status?: string;
  title?: string | null;
  createdAt?: string;
  lastTurnAt?: string | null;
  triggerRunId?: string | null;
  a2aEndpointId?: string | null;
  a2aClientName?: string | null;
  parentAgentSessionId?: string | null;
};

const seedSession = async (seed: SessionSeed) => {
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status", "title", "created_at", "updated_at",
        "trigger_run_id", "a2a_endpoint_id", "a2a_client_name", "parent_agent_session_id", "last_turn_at")
     VALUES ($1, $2, $3, $4, $11, $5, $5, $6, $7, $8, $9, $10)`,
    [
      seed.id,
      seed.workspaceId ?? "ws-1",
      seed.agentId ?? "parent-agent",
      seed.status ?? "succeeded",
      seed.createdAt ?? "2026-01-01T00:00:00.000Z",
      seed.triggerRunId ?? null,
      seed.a2aEndpointId ?? null,
      seed.a2aClientName ?? null,
      seed.parentAgentSessionId ?? null,
      seed.lastTurnAt ?? null,
      seed.title ?? null,
    ],
  );
};

const seedMessage = async (
  sessionId: string,
  id: string,
  text: string,
  parentId: string | null = null,
) => {
  await pg.query(
    `INSERT INTO "agent_session_message"
       ("agent_session_id", "id", "parent_id", "role", "parts", "created_at")
     VALUES ($1, $2, $3, 'user', $4::jsonb, now())`,
    [sessionId, id, parentId, JSON.stringify([{ type: "text", text }])],
  );
  await pg.query(
    `UPDATE "agent_session" SET "active_leaf_id" = $2 WHERE "id" = $1`,
    [sessionId, id],
  );
};

beforeEach(async () => {
  vi.clearAllMocks();
  await pg.exec(`
    DELETE FROM "agent_session";
    DELETE FROM "agent_session_message";
  `);

  await seedSession({
    id: "parent-interactive",
    agentId: "parent-agent",
    createdAt: "2026-02-01T00:00:00.000Z",
  });
  await seedSession({
    id: "trig-run-1",
    agentId: "parent-agent",
    triggerRunId: "trig-run-1",
    createdAt: "2026-02-02T00:00:00.000Z",
  });
  await seedSession({
    id: "parent-a2a",
    agentId: "parent-agent",
    a2aEndpointId: "ep-1",
    a2aClientName: "Client One",
    createdAt: "2026-02-03T00:00:00.000Z",
  });
  await seedSession({
    id: "other-agent-ui",
    agentId: "other-agent",
    createdAt: "2026-02-04T00:00:00.000Z",
  });
  await seedSession({
    id: "ws2-parent",
    workspaceId: "ws-2",
    agentId: "ws2-parent-agent",
    createdAt: "2026-02-05T00:00:00.000Z",
  });

  await seedSession({
    id: "del-earlier",
    agentId: "child-agent",
    parentAgentSessionId: "parent-interactive",
    createdAt: "2026-03-01T00:00:00.000Z",
    lastTurnAt: "2026-03-10T00:00:00.000Z",
  });
  await seedMessage(
    "del-earlier",
    "m-earlier",
    "Summarise the report\nMore detail",
  );

  await seedSession({
    id: "del-trigger",
    agentId: "child-agent",
    parentAgentSessionId: "trig-run-1",
    status: "running",
    createdAt: "2026-03-02T00:00:00.000Z",
  });
  await seedMessage("del-trigger", "m-trigger", "Nightly check\nMore detail");

  await seedSession({
    id: "del-a2a",
    agentId: "child-agent",
    parentAgentSessionId: "parent-a2a",
    status: "failed",
    createdAt: "2026-03-03T00:00:00.000Z",
  });
  await seedMessage("del-a2a", "m-a2a", "Answer the client\nMore detail");

  await seedSession({
    id: "del-other-agent",
    agentId: "child-agent",
    parentAgentSessionId: "other-agent-ui",
    createdAt: "2026-03-04T00:00:00.000Z",
  });
  await seedMessage("del-other-agent", "m-other-agent", "Other agent task");

  await seedSession({
    id: "del-other-workspace",
    workspaceId: "ws-2",
    agentId: "ws2-parent-agent",
    parentAgentSessionId: "ws2-parent",
    createdAt: "2026-03-05T00:00:00.000Z",
  });
  await seedMessage(
    "del-other-workspace",
    "m-other-workspace",
    "Elsewhere task",
  );
});

const tool = (over: Partial<CreateDelegatedTaskToolsArgs> = {}) =>
  createDelegatedTaskTools({
    orgId: "org-1",
    workspaceId: "ws-1",
    agentId: "parent-agent",
    sessionId: "parent-interactive",
    textBudgetChars: 20_000,
    ...over,
  });

type TranscriptPage = {
  session: {
    id: string;
    label: string;
    agentName?: string;
    delegatedByAgentName?: string;
    status: string;
  };
  messages: unknown[];
  nextCursor: string | null;
};

const readPage = async (
  agentSessionId: string,
  over: Partial<CreateDelegatedTaskToolsArgs> = {},
): Promise<TranscriptPage> =>
  await callOkTool(tool(over).readDelegatedTask, {
    agentSessionId,
  });

describe("listDelegatedTasks", () => {
  it("lists the calling Agent's delegated tasks newest first with the task's label line", async () => {
    const { tasks } = await callOkTool(tool().listDelegatedTasks, {});

    expect(tasks.map((task) => task.id)).toEqual([
      "del-a2a",
      "del-trigger",
      "del-earlier",
    ]);
    expect(tasks.find((task) => task.id === "del-earlier")).toEqual({
      id: "del-earlier",
      agentName: "Researcher",
      task: "Summarise the report",
      status: "succeeded",
      createdAt: new Date("2026-03-01T00:00:00.000Z"),
      startedHere: true,
    });
    expect(tasks.find((task) => task.id === "del-trigger")).toMatchObject({
      status: "running",
      task: "Nightly check",
      startedHere: false,
    });
    expect(tasks.find((task) => task.id === "del-a2a")).toMatchObject({
      status: "failed",
      task: "Answer the client",
    });
    for (const task of tasks) {
      expect(task).not.toHaveProperty("workspaceId");
      expect(task).not.toHaveProperty("parentAgentSessionId");
    }
  });

  it("labels a task and its Transcript header by the delegated Session's title", async () => {
    await pg.exec(`
      UPDATE "agent_session" SET "title" = 'Invoice chase'
      WHERE "id" = 'del-earlier';
    `);

    const { tasks } = await callOkTool(tool().listDelegatedTasks, {});
    expect(tasks.find((task) => task.id === "del-earlier")?.task).toBe(
      "Invoice chase",
    );

    const result = await readPage("del-earlier");
    expect(result.session.label).toBe("2026-03-10 · Invoice chase");
  });

  it("pages with limit and offset, and defaults to twenty", async () => {
    const tools = tool();
    const first = await callOkTool(tools.listDelegatedTasks, { limit: 2 });
    const second = await callOkTool(tools.listDelegatedTasks, {
      limit: 2,
      offset: 2,
    });

    expect(first.tasks.map((task) => task.id)).toEqual([
      "del-a2a",
      "del-trigger",
    ]);
    expect(second.tasks.map((task) => task.id)).toEqual(["del-earlier"]);

    const schema = tools.listDelegatedTasks.inputSchema as unknown as {
      safeParse: (value: unknown) => { success: boolean };
    };
    expect(schema.safeParse({}).success).toBe(true);
    expect(schema.safeParse({ limit: 1 }).success).toBe(true);
    expect(schema.safeParse({ limit: 50 }).success).toBe(true);
    expect(schema.safeParse({ limit: 0 }).success).toBe(false);
    expect(schema.safeParse({ limit: 51 }).success).toBe(false);
    expect(schema.safeParse({ offset: -1 }).success).toBe(false);
  });

  it("leaves out non-delegated Sessions, another Agent's tasks and another Workspace's", async () => {
    for (const agentId of ["parent-agent", "other-agent", "ws2-parent-agent"]) {
      const { tasks } = await callOkTool(
        tool({ agentId }).listDelegatedTasks,
        {},
      );
      expect(
        tasks.map((task) => task.id),
        agentId,
      ).not.toContain("parent-interactive");
      expect(
        tasks.map((task) => task.id),
        agentId,
      ).not.toContain("other-agent-ui");
    }

    const parent = await callOkTool(tool().listDelegatedTasks, {});
    expect(parent.tasks.map((task) => task.id)).not.toContain(
      "del-other-agent",
    );
    expect(parent.tasks.map((task) => task.id)).not.toContain(
      "del-other-workspace",
    );

    const other = await callOkTool(
      tool({ agentId: "other-agent" }).listDelegatedTasks,
      {},
    );
    expect(other.tasks.map((task) => task.id)).toEqual(["del-other-agent"]);
  });

  it("returns an empty list for an Agent with no delegated tasks", async () => {
    await pg.exec(`
      DELETE FROM "agent_session" WHERE "parent_agent_session_id" IS NOT NULL;
    `);
    expect(await callOkTool(tool().listDelegatedTasks, {})).toEqual({
      tasks: [],
    });
  });
});

describe("readDelegatedTask", () => {
  it("dates a task label by the delegated Session's last Turn", async () => {
    const result = await readPage("del-earlier");

    expect(result.session.label).toBe("2026-03-10 · Summarise the report");
  });

  it.each([
    ["an earlier Session", "del-earlier", "Summarise the report"],
    ["a Trigger run", "del-trigger", "Nightly check"],
    ["an A2A Session", "del-a2a", "Answer the client"],
  ])("reads a task delegated from %s", async (_, agentSessionId, task) => {
    const result = await readPage(agentSessionId);

    expect(result.session).toMatchObject({
      id: agentSessionId,
      agentName: "Researcher",
      delegatedByAgentName: "Parent Agent",
    });
    expect(result.session.label).toContain(task);
    expect(result.messages).toHaveLength(1);
    expect(result.nextCursor).toBeNull();
  });

  it("reports another Agent's delegated task, that Agent's Sessions with the User, another Workspace and missing ids as not found", async () => {
    const tools = tool();
    for (const agentSessionId of [
      "del-other-agent",
      "other-agent-ui",
      "del-other-workspace",
      "parent-interactive",
      "missing",
    ]) {
      expect(
        await callTool(tools.readDelegatedTask, { agentSessionId }),
      ).toEqual({ error: "Session not found" });
    }
  });

  it("allows another Agent to read only its own delegated tasks", async () => {
    expect(
      (await readPage("del-other-agent", { agentId: "other-agent" })).session
        .id,
    ).toBe("del-other-agent");
    expect(
      await callTool(tool({ agentId: "other-agent" }).readDelegatedTask, {
        agentSessionId: "del-earlier",
      }),
    ).toEqual({ error: "Session not found" });
  });

  it("walks a long delegated Session across pages, returning every message once", async () => {
    await seedSession({
      id: "del-long",
      agentId: "child-agent",
      parentAgentSessionId: "parent-interactive",
      createdAt: "2026-03-10T00:00:00.000Z",
    });
    let parentId: string | null = null;
    for (let i = 0; i < AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES + 1; i++) {
      const id = `long-m${i}`;
      await seedMessage("del-long", id, id, parentId);
      parentId = id;
    }

    const tools = tool();
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    for (;;) {
      const page = await callOkTool(tools.readDelegatedTask, {
        agentSessionId: "del-long",
        ...(cursor ? { cursor } : {}),
      });
      expect(page.messages.length).toBeLessThanOrEqual(
        AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES,
      );
      for (const message of page.messages) {
        const part = message.parts[0];
        if (part.type === "text") seen.push(part.text);
      }
      pages += 1;
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }

    expect(pages).toBeGreaterThan(1);
    expect(seen).toEqual(
      Array.from(
        { length: AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES + 1 },
        (_, i) => `long-m${i}`,
      ),
    );
  });

  it("names readDelegatedTask in cursor errors and keeps a long page intact under the tool-result cap", async () => {
    const tools = tool();
    expect(
      await callTool(tools.readDelegatedTask, {
        agentSessionId: "del-earlier",
        cursor: "bad",
      }),
    ).toEqual({
      error:
        "Invalid cursor. Call readDelegatedTask again without a cursor to start from the beginning.",
    });

    const page = expectOk(
      await callTool(tools.readDelegatedTask, {
        agentSessionId: "del-earlier",
      }),
    );
    await expect(
      capToolResult(page, "readDelegatedTask", 20_000),
    ).resolves.toEqual(page);
  });
  it("shows steering in a delegated task's reply as the User's, in place", async () => {
    await seedSession({
      id: "del-steer",
      agentId: "child-agent",
      parentAgentSessionId: "parent-interactive",
      createdAt: "2026-03-11T00:00:00.000Z",
    });
    await pg.query(
      `INSERT INTO "agent_session_message"
         ("agent_session_id", "id", "parent_id", "role", "parts", "created_at")
       VALUES
         ('del-steer', 'task', NULL, 'user', $1::jsonb, now() - interval '2 minutes'),
         ('del-steer', 'reply', 'task', 'assistant', $2::jsonb, now() - interval '1 minute')`,
      [
        JSON.stringify([{ type: "text", text: "Read the report" }]),
        JSON.stringify([
          { type: "text", text: "before steer" },
          {
            type: "steering-message",
            id: "entry-1",
            parts: [{ type: "text", text: "steer words" }],
          },
          { type: "text", text: "after steer" },
        ]),
      ],
    );
    await pg.query(
      `UPDATE "agent_session" SET "active_leaf_id" = 'reply'
       WHERE "id" = 'del-steer'`,
    );

    const page = await readPage("del-steer");

    expect(
      page.messages.map((message) => (message as { role: string }).role),
    ).toEqual(["user", "assistant", "user", "assistant"]);
    expect(
      page.messages.map((message) =>
        (message as { parts: Array<{ text?: string }> }).parts.map(
          (part) => part.text,
        ),
      ),
    ).toEqual([
      ["Read the report"],
      ["before steer"],
      ["steer words"],
      ["after steer"],
    ]);
  });
});
