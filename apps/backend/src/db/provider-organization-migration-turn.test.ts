import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import type { LanguageModelV3StreamPart } from "@ai-sdk/provider";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import {
  applyMigration,
  migratedPglite,
} from "./migrated-pglite.test-fixtures.ts";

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

vi.mock("../services/provider.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/provider.ts")>()),
  openProvider: () => ({
    languageModel: () =>
      new MockLanguageModelV3({
        doStream: () => {
          model.calls += 1;
          return Promise.resolve({
            stream: convertArrayToReadableStream(
              streamChunks("Reply after upgrade.", `t${model.calls}`),
            ),
          });
        },
        doGenerate: () => Promise.reject(new Error("no generation in tests")),
      }),
  }),
}));

const { startTurn } = await import("../services/turn-start.ts");
const { runRegistry } = await import("../runs/run-registry.ts");

const MIGRATION = "0116_v5_upgrade";
const OWNER = "owner-1";
const WORKSPACE = "ws-1";

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite(MIGRATION);
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('${OWNER}', 'Olive', 'olive@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('${WORKSPACE}', 'org-1', '${OWNER}', 'Support');
    INSERT INTO "provider"
      ("id", "workspace_id", "organization_id", "name", "provider_type", "api_key",
       "modelIds", "task_model_id", "memory_extraction_model_id")
      VALUES
        ('p-org', NULL, 'org-1', 'Core', 'OpenAI', 'k-org',
         '[{"id":"m","passthroughFileTypes":[]}]'::jsonb, 'm', 'm'),
        ('p-ws', '${WORKSPACE}', NULL, 'Core', 'OpenAI', 'sk-migrated',
         '[{"id":"m","passthroughFileTypes":[]}]'::jsonb, 'm', 'm');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-1', '${WORKSPACE}', 'p-ws', 'Helper', 'Helps', 'm');
    INSERT INTO "chat"
      ("id", "title", "workspace_id", "agent_id", "status", "run_heartbeat_at")
      VALUES ('session-1', 'Chat', '${WORKSPACE}', 'agent-1', 'succeeded', now());
  `);
  await applyMigration(pg, MIGRATION);
  // why: a Turn runs on today's code, which also needs the tables added since
  await applyMigration(pg, "0117_turn_record");
}, 120_000);

afterAll(() => pg.close());

afterEach(async () => {
  for (const { runId } of runRegistry.heldRuns()) runRegistry.cancel(runId);
  await runRegistry.whenIdle(2_000);
});

describe(`${MIGRATION} — an Agent on a converted Provider`, () => {
  it("completes a Turn after the upgrade", async () => {
    const response = await startTurn({
      scope: {
        principal: { kind: "user", userId: OWNER, name: "Olive" },
        orgId: "org-1",
        workspaceId: WORKSPACE,
        isWorkspaceOwner: true,
      },
      agentSessionId: "session-1",
      request: {
        trigger: "submit",
        agentId: "agent-1",
        message: {
          id: "u-1",
          role: "user",
          parts: [{ type: "text", text: "hello" }],
        },
        parentId: null,
      },
      includeMemories: false,
      origin: "http://backend",
      caller: "owner",
    });

    await vi.waitFor(
      async () => {
        const { rows } = await pg.query<{ status: string }>(
          `SELECT "status" FROM "agent_session" WHERE "id" = 'session-1'`,
        );
        expect(rows[0]?.status).toBe("succeeded");
        const { rows: messages } = await pg.query<{
          role: string;
          parts: unknown;
        }>(
          `SELECT "role", "parts" FROM "agent_session_message"
            WHERE "agent_session_id" = 'session-1' ORDER BY "created_at", "id"`,
        );
        expect(messages.map((m) => m.role)).toEqual(["user", "assistant"]);
        expect(JSON.stringify(messages[1]?.parts)).toContain(
          "Reply after upgrade.",
        );
      },
      { timeout: 10_000 },
    );
    expect(model.calls).toBe(1);
    await response.body?.cancel();
  });
});
