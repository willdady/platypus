import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import type { LanguageModelV3StreamPart } from "@ai-sdk/provider";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { mockSession } from "../test-utils.ts";

const { holder, model } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  model: { calls: 0 },
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

const USAGE = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 4, text: 4, reasoning: undefined },
};

const streamChunks = (
  text: string,
  id: string,
): LanguageModelV3StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id },
  { type: "text-delta", id, delta: text },
  { type: "text-end", id },
  {
    type: "finish",
    finishReason: { unified: "stop", raw: "stop" },
    usage: USAGE,
  },
];

vi.mock("./provider.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./provider.ts")>()),
  openProvider: () => ({
    languageModel: () =>
      new MockLanguageModelV3({
        doStream: () => {
          model.calls += 1;
          return Promise.resolve({
            stream: convertArrayToReadableStream(
              streamChunks("Reply complete.", `t${model.calls}`),
            ),
          });
        },
        doGenerate: () => Promise.reject(new Error("no generation in tests")),
      }),
  }),
}));

const { startTurn } = await import("./turn-start.ts");
const { runRegistry } = await import("../runs/run-registry.ts");
const { default: app } = await import("../server.ts");

const ORG = "org-1";
const OWNER = "owner-1";
const WORKSPACE = "ws-attach";
const BLUEPRINT_WORKSPACE = "ws-blueprint";
const GAP_WORKSPACE = "ws-gap";
const AGENT = "a-needs-root";
const PROVIDER = "p-needs";

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('${OWNER}', 'Olive', 'olive@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('${ORG}', 'Acme');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role")
      VALUES ('m-owner', '${ORG}', '${OWNER}', 'admin');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES
        ('${WORKSPACE}', '${ORG}', '${OWNER}', 'Attach'),
        ('${BLUEPRINT_WORKSPACE}', '${ORG}', '${OWNER}', 'Blueprint'),
        ('${GAP_WORKSPACE}', '${ORG}', '${OWNER}', 'Gap');
    INSERT INTO "provider"
      ("id", "workspace_id", "organization_id", "name", "provider_type", "api_key",
       "modelIds", "memory_extraction_model_id")
      VALUES ('${PROVIDER}', NULL, '${ORG}', 'Needs Provider', 'OpenAI', 'key',
              '[{"id":"m","passthroughFileTypes":[]}]'::jsonb, 'm');
    INSERT INTO "skill" ("id", "organization_id", "name", "description", "body")
      VALUES ('s-needs', '${ORG}', 'Needs Skill', 'A skill', 'Do it');
    INSERT INTO "agent"
      ("id", "organization_id", "provider_id", "name", "description", "model_id",
       "skill_ids", "sub_agent_ids")
      VALUES
        ('${AGENT}', '${ORG}', '${PROVIDER}', 'Needs Root', 'Helps', 'm',
         '["s-needs"]'::jsonb, '["a-needs-child"]'::jsonb),
        ('a-needs-child', '${ORG}', '${PROVIDER}', 'Needs Child', 'Helps', 'm',
         '[]'::jsonb, '["${AGENT}"]'::jsonb);
    INSERT INTO "blueprint" ("id", "organization_id", "name")
      VALUES ('bp-needs', '${ORG}', 'Needs kit');
    INSERT INTO "blueprint_item" ("id", "blueprint_id", "resource_type", "resource_id")
      VALUES ('bi-needs', 'bp-needs', 'agent', '${AGENT}');
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  model.calls = 0;
  mockSession({
    id: OWNER,
    name: "Olive",
    email: "olive@example.com",
    role: "admin",
  });
  await pg.exec(`
    UPDATE "agent_session" SET "active_leaf_id" = NULL;
    DELETE FROM "agent_session_message";
    DELETE FROM "agent_session";
    DELETE FROM "attachment"
      WHERE "workspace_id" IN ('${WORKSPACE}', '${BLUEPRINT_WORKSPACE}', '${GAP_WORKSPACE}');
  `);
});

afterEach(async () => {
  for (const { runId } of runRegistry.heldRuns()) runRegistry.cancel(runId);
  await runRegistry.whenIdle(2_000);
  await runRegistry.whenIdle(2_000);
});

const seedSession = (id: string, workspaceId: string) =>
  pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status", "run_heartbeat_at")
     VALUES ($1, $2, $3, 'succeeded', now())`,
    [id, workspaceId, AGENT],
  );

const startReplyTurn = (sessionId: string, workspaceId: string) =>
  startTurn({
    scope: {
      principal: { kind: "user", userId: OWNER, name: "Olive" },
      orgId: ORG,
      workspaceId,
      isWorkspaceOwner: true,
    },
    agentSessionId: sessionId,
    request: {
      trigger: "submit",
      agentId: AGENT,
      message: {
        id: `u-${sessionId}`,
        role: "user",
        parts: [{ type: "text", text: "hello" }],
      },
      parentId: null,
    },
    includeMemories: false,
    origin: "http://backend",
    caller: "owner",
  });

const waitForReply = async (sessionId: string) => {
  await vi.waitFor(
    async () => {
      const { rows } = await pg.query<{ status: string }>(
        `SELECT "status" FROM "agent_session" WHERE "id" = $1`,
        [sessionId],
      );
      expect(rows[0]?.status).toBe("succeeded");
      const { rows: messages } = await pg.query<{
        role: string;
        parts: unknown;
      }>(
        `SELECT "role", "parts" FROM "agent_session_message"
         WHERE "agent_session_id" = $1 ORDER BY "created_at", "id"`,
        [sessionId],
      );
      expect(messages.map((message) => message.role)).toEqual([
        "user",
        "assistant",
      ]);
      expect(JSON.stringify(messages[1]?.parts)).toContain("Reply complete.");
    },
    { timeout: 10_000 },
  );
};

const attachBody = (includeNeeds: boolean) =>
  JSON.stringify({
    resourceType: "agent",
    resourceId: AGENT,
    ...(includeNeeds ? { includeNeeds: true } : {}),
  });

const postAttach = (workspaceId: string, includeNeeds: boolean) =>
  app.request(`/organizations/${ORG}/workspaces/${workspaceId}/attachments`, {
    method: "POST",
    body: attachBody(includeNeeds),
    headers: { "Content-Type": "application/json" },
  });

const attachmentsOf = async (workspaceId: string) => {
  const { rows } = await pg.query<{
    resource_type: string;
    resource_id: string;
  }>(
    `SELECT "resource_type", "resource_id" FROM "attachment"
     WHERE "workspace_id" = $1`,
    [workspaceId],
  );
  return rows.map((row) => `${row.resource_type}:${row.resource_id}`).sort();
};

describe("attaching what a Shared Agent needs, through the real AgentRunner", () => {
  it("gives a Workspace where the Agent replies after one confirming attach", async () => {
    const res = await postAttach(WORKSPACE, true);
    expect(res.status).toBe(201);

    await seedSession("s-attach", WORKSPACE);
    const response = await startReplyTurn("s-attach", WORKSPACE);
    await waitForReply("s-attach");
    expect(model.calls).toBe(1);
    await response.body?.cancel();
  });

  it("gives a Workspace where the Agent replies after applying a Blueprint", async () => {
    const res = await app.request(
      `/organizations/${ORG}/blueprints/bp-needs/apply`,
      {
        method: "POST",
        body: JSON.stringify({ workspaceId: BLUEPRINT_WORKSPACE }),
        headers: { "Content-Type": "application/json" },
      },
    );
    expect(res.status).toBe(200);

    await seedSession("s-blueprint", BLUEPRINT_WORKSPACE);
    const response = await startReplyTurn("s-blueprint", BLUEPRINT_WORKSPACE);
    await waitForReply("s-blueprint");
    expect(model.calls).toBe(1);
    await response.body?.cancel();
  });

  it("says the Provider is not attached in plain words, then Attach missing repairs it", async () => {
    await pg.query(
      `INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
       VALUES ('att-gap-root', $1, 'agent', $2)`,
      [GAP_WORKSPACE, AGENT],
    );
    await seedSession("s-gap-fail", GAP_WORKSPACE);

    let failure: unknown;
    try {
      await startReplyTurn("s-gap-fail", GAP_WORKSPACE);
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    const message = (failure as Error).message;
    expect(message).toBe(
      "This Agent's Provider is not attached to this Workspace. Ask an Organization admin to attach it.",
    );
    expect(message).not.toContain(PROVIDER);
    expect(message).not.toContain("{");
    expect(model.calls).toBe(0);
    await runRegistry.whenIdle(2_000);

    const repair = await postAttach(GAP_WORKSPACE, true);
    expect(repair.status).toBe(201);
    expect(await attachmentsOf(GAP_WORKSPACE)).toEqual([
      "agent:a-needs-child",
      "agent:a-needs-root",
      "provider:p-needs",
      "skill:s-needs",
    ]);

    await seedSession("s-gap-reply", GAP_WORKSPACE);
    const response = await startReplyTurn("s-gap-reply", GAP_WORKSPACE);
    await waitForReply("s-gap-reply");
    expect(model.calls).toBe(1);
    await response.body?.cancel();
  });
});
