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

const { mockGenerateText, mockOpenProvider } = vi.hoisted(() => ({
  mockGenerateText: vi.fn(),
  mockOpenProvider: vi.fn(),
}));

vi.mock("ai", () => ({ generateText: mockGenerateText }));
vi.mock("./provider.ts", async (importActual) => ({
  ...(await importActual<typeof import("./provider.ts")>()),
  openProvider: mockOpenProvider,
}));

const { holder } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

const { deleteAllMemory } = await import("./memory-delete.ts");
const { processMemoryExtractionBatch } = await import("./memory-extraction.ts");
const {
  parseMemorySnapshot,
  renderMemorySnapshot,
  retrieveMemorySnapshot,
  serializeMemorySnapshot,
} = await import("./memory-retrieval.ts");

let pg: PGlite;

// why: the pglite connection stands in for the node-postgres one the service accepts
const database = () =>
  holder.db! as unknown as Parameters<typeof deleteAllMemory>[0];

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
}, 60_000);

afterAll(() => pg.close());

const rows = async <T>(query: string, params?: unknown[]) =>
  (await pg.query<T>(query, params)).rows;

const seed = async () => {
  await pg.exec(`
    DELETE FROM "user_fact";
    DELETE FROM "agent_session";
    DELETE FROM "agent_session_message";
    DELETE FROM "agent_session_recap";
    DELETE FROM "agent";
    DELETE FROM "provider";
    DELETE FROM "workspace";
    DELETE FROM "organization";
    DELETE FROM "user";
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace"
      ("id", "organization_id", "owner_id", "name", "memory_extraction_provider_id")
      VALUES ('ws-1', 'org-1', 'u1', 'Support', NULL);
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p-extract', 'org-1', 'Extract', 'OpenAI', 'sk-test', '[]', 'gpt-4o-mini');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-extract' || '-' || 'ws-1', 'ws-1', 'provider', 'p-extract');
    UPDATE "workspace" SET "memory_extraction_provider_id" = 'p-extract' WHERE "id" = 'ws-1';
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p-extract', 'Agent', 'Helps', 'gpt-4o-mini', 0);
    INSERT INTO "agent_session"
      ("id", "workspace_id", "agent_id", "status",
       "last_turn_at", "run_heartbeat_at", "created_at",
       "memory_extraction_status", "memory_attempts",
       "memory_claim", "last_memory_processed_at")
      VALUES ('s1', 'ws-1', 'agent-1', 'succeeded',
              now() - interval '2 hours', now() - interval '2 hours',
              now() - interval '3 hours', 'completed', 0, NULL, now());
    INSERT INTO "agent_session_message"
      ("agent_session_id", "id", "parent_id", "role", "parts", "created_at")
      VALUES
        ('s1', 'm0', NULL, 'user',
         '[{"type":"text","text":"OLD QUESTION"}]'::jsonb, now() - interval '3 hours'),
        ('s1', 'm1', 'm0', 'assistant',
         '[{"type":"text","text":"OLD ANSWER"}]'::jsonb, now() - interval '3 hours');
    UPDATE "agent_session"
      SET "active_leaf_id" = 'm1', "memory_cursor_id" = 'm1'
      WHERE "id" = 's1';
    INSERT INTO "agent_session_recap"
      ("agent_session_id", "recap", "covered_messages", "updated_at")
      VALUES ('s1', 'OLD RECAP', '[]'::jsonb, now() - interval '2 hours');
    INSERT INTO "user_fact"
      ("id", "workspace_id", "text", "author", "agent_session_id")
      VALUES ('fact-old', 'ws-1', 'OLD FACT', 'job', 's1');
  `);
};

const appendTurn = async (
  userId: string,
  replyId: string,
  userText: string,
  replyText: string,
) => {
  await pg.query(
    `INSERT INTO "agent_session_message"
       ("agent_session_id", "id", "parent_id", "role", "parts", "created_at")
     VALUES
       ('s1', $1, 'm1', 'user', $3::jsonb, now()),
       ('s1', $2, $1, 'assistant', $4::jsonb, now())`,
    [
      userId,
      replyId,
      JSON.stringify([{ type: "text", text: userText }]),
      JSON.stringify([{ type: "text", text: replyText }]),
    ],
  );
  await pg.query(
    `UPDATE "agent_session"
        SET "active_leaf_id" = $1,
            "last_turn_at" = now() - interval '2 hours',
            "run_heartbeat_at" = now() - interval '2 hours',
            "status" = 'succeeded'
      WHERE "id" = 's1'`,
    [replyId],
  );
};

const reply = (recap: string, facts?: unknown): string => {
  const factsSection =
    facts === undefined
      ? ""
      : `\n<facts>\n${typeof facts === "string" ? facts : JSON.stringify(facts)}\n</facts>`;
  return `<recap>\n${recap}\n</recap>${factsSection}`;
};

beforeEach(() => {
  vi.clearAllMocks();
  mockOpenProvider.mockReturnValue({
    languageModel: vi.fn(() => ({ id: "model" })),
  });
  mockGenerateText.mockResolvedValue({ text: reply("New recap") });
});

describe("Memory after Delete all", () => {
  it("makes no model call for old messages and leaves the next Turn with no memories block", async () => {
    await seed();
    await deleteAllMemory(database(), { workspaceId: "ws-1", ownerId: "u1" });

    await processMemoryExtractionBatch();
    expect(mockGenerateText).not.toHaveBeenCalled();

    const snapshot = await retrieveMemorySnapshot({
      agentId: "agent-1",
      workspaceId: "ws-1",
      excludeAgentSessionId: "s1",
    });
    expect(snapshot).toEqual({ facts: [], recaps: [] });
    const serialized = serializeMemorySnapshot(snapshot);
    expect(renderMemorySnapshot(parseMemorySnapshot(serialized)!)).toBe("");
  });

  it("recaps a continued Session from its new messages only", async () => {
    await seed();
    await deleteAllMemory(database(), { workspaceId: "ws-1", ownerId: "u1" });
    await appendTurn("new-user", "new-assistant", "NEW QUESTION", "NEW ANSWER");
    mockGenerateText.mockResolvedValueOnce({
      text: reply("New recap", [{ op: "add", text: "New fact" }]),
    });

    await processMemoryExtractionBatch();

    expect(mockGenerateText).toHaveBeenCalledTimes(1);
    const prompt = (mockGenerateText.mock.calls[0] as [{ prompt: string }])[0]
      .prompt;
    expect(prompt).toContain("NEW QUESTION");
    expect(prompt).toContain("NEW ANSWER");
    expect(prompt).not.toContain("OLD QUESTION");
    expect(prompt).not.toContain("OLD ANSWER");
    expect(prompt).not.toContain("OLD RECAP");
    expect(prompt).not.toContain("OLD FACT");

    expect(
      await rows(
        `SELECT "recap", "covered_messages" FROM "agent_session_recap"
          WHERE "agent_session_id" = 's1'`,
      ),
    ).toEqual([
      {
        recap: "New recap",
        covered_messages: [
          { id: "new-user", chars: "NEW QUESTION".length },
          { id: "new-assistant", chars: "NEW ANSWER".length },
        ],
      },
    ]);
    expect(
      await rows(`SELECT "text", "author" FROM "user_fact" ORDER BY "text"`),
    ).toEqual([{ text: "New fact", author: "job" }]);
  });

  it("does not bring old messages back into a recap when an old message is edited", async () => {
    await seed();
    await deleteAllMemory(database(), { workspaceId: "ws-1", ownerId: "u1" });
    await appendTurn("new-user", "new-assistant", "NEW QUESTION", "NEW ANSWER");
    await pg.query(
      `UPDATE "agent_session_message"
          SET "parts" = $1::jsonb
        WHERE "agent_session_id" = 's1' AND "id" = 'm0'`,
      [JSON.stringify([{ type: "text", text: "EDITED OLD QUESTION" }])],
    );

    await processMemoryExtractionBatch();

    expect(mockGenerateText).toHaveBeenCalledTimes(1);
    const prompt = (mockGenerateText.mock.calls[0] as [{ prompt: string }])[0]
      .prompt;
    expect(prompt).toContain("NEW QUESTION");
    expect(prompt).not.toContain("EDITED OLD QUESTION");
    expect(prompt).not.toContain("OLD ANSWER");
  });
});
