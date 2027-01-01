import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import {
  AGENT_SESSION_TRANSCRIPT_PAGE_MAX_BYTES,
  AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES,
} from "@platypus/schemas";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { callOkTool } from "../test-utils.ts";

const { holder, queries } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  queries: [] as { query: string; params: unknown[] }[],
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

const { createAgentSessionTools } = await import("./sessions.ts");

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
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', 'org-1', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || 'ws-1', 'ws-1', 'provider', 'p1');
    INSERT INTO "agent"
      ("id", "workspace_id", "organization_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', 'ws-1', NULL, 'p1', 'Researcher', 'Helps', 'm', 0);
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  queries.length = 0;
  await pg.exec(`DELETE FROM "agent_session";`);
});

const createSession = async (activeLeafId: string | null = null) => {
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status", "active_leaf_id", "created_at", "updated_at")
     VALUES ('chat-1', 'ws-1', 'agent-1', 'succeeded', $1,
             '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
    [activeLeafId],
  );
};

const tools = () =>
  createAgentSessionTools("org-1", "ws-1", "chat-invoking").readTranscript;

describe("readTranscript loading", () => {
  it("loads only a bounded number of messages' parts for the first page", async () => {
    await createSession();
    await pg.exec(`
      INSERT INTO "agent_session_message"
        ("agent_session_id", "id", "parent_id", "role", "parts", "created_at")
      SELECT
        'chat-1',
        'm' || lpad(i::text, 3, '0'),
        CASE
          WHEN i = 0 THEN NULL
          ELSE 'm' || lpad((i - 1)::text, 3, '0')
        END,
        CASE WHEN i % 2 = 0 THEN 'user' ELSE 'assistant' END,
        jsonb_build_array(
          jsonb_build_object('type', 'text', 'text', 'message ' || i::text)
        ),
        timestamptz '2026-01-01T00:00:00Z' + make_interval(secs => i)
      FROM generate_series(0, 499) AS i;
      UPDATE "agent_session" SET "active_leaf_id" = 'm499' WHERE "id" = 'chat-1';
    `);
    queries.length = 0;

    const result = await callOkTool(tools(), { agentSessionId: "chat-1" });

    expect(result.session.label).toBe("2026-01-01 · message 0");
    expect(result.messages).toHaveLength(
      AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES,
    );
    expect(result.nextCursor).not.toBeNull();

    const partsQueries = queries.filter(({ query }) =>
      query.includes('"parts"'),
    );
    expect(partsQueries.length).toBeGreaterThan(0);
    let loadedIds = 0;
    for (const { query, params } of partsQueries) {
      expect(query.toLowerCase()).toContain('"id" in');
      // why: the Session id plus one id for each message whose parts are read
      expect(params.length - 1).toBeLessThanOrEqual(
        AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES,
      );
      loadedIds += params.length - 1;
    }
    expect(loadedIds).toBeLessThanOrEqual(
      AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES + 1,
    );
  });

  it("pages through the whole Session with branches, deleted and steering messages, and oversized previews", async () => {
    await createSession();
    const messageParts = (index: number) => {
      if (index === 20)
        return [
          {
            type: "text",
            text: `oversized ${"x".repeat(AGENT_SESSION_TRANSCRIPT_PAGE_MAX_BYTES)}TAIL`,
          },
        ];
      if (index === 30)
        return [
          { type: "text", text: "before steer" },
          {
            type: "steering-message",
            id: "steer-1",
            parts: [{ type: "text", text: "steer words" }],
          },
          { type: "text", text: "after steer" },
        ];
      return [{ type: "text", text: `message ${index}` }];
    };
    for (let index = 0; index < 80; index += 1) {
      await pg.query(
        `INSERT INTO "agent_session_message"
           ("agent_session_id", "id", "parent_id", "role", "parts", "created_at")
         VALUES ('chat-1', $1, $2, $3, $4::jsonb,
                 timestamptz '2026-01-01T00:00:00Z' + make_interval(secs => $5))`,
        [
          `m${index}`,
          index === 0 ? null : `m${index - 1}`,
          index === 30 ? "assistant" : index % 2 === 0 ? "user" : "assistant",
          JSON.stringify(messageParts(index)),
          index,
        ],
      );
    }
    await pg.exec(`
      INSERT INTO "agent_session_message"
        ("agent_session_id", "id", "parent_id", "role", "parts", "created_at")
      VALUES (
        'chat-1', 'alternative', 'm1', 'assistant',
        '[{"type":"text","text":"alternative branch"}]'::jsonb,
        '2026-01-02T00:00:00Z'
      );
      UPDATE "agent_session_message"
      SET "deleted_at" = now()
      WHERE "agent_session_id" = 'chat-1' AND "id" = 'm10';
      UPDATE "agent_session" SET "active_leaf_id" = 'm79' WHERE "id" = 'chat-1';
    `);

    const flattened: { role: string; text: string }[] = [];
    const labels = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    for (;;) {
      const page = await callOkTool(tools(), {
        agentSessionId: "chat-1",
        ...(cursor ? { cursor } : {}),
      });
      labels.add(page.session.label);
      pages += 1;
      for (const message of page.messages) {
        flattened.push({
          role: message.role,
          text: message.parts
            .map((part) => (part.type === "text" ? part.text : ""))
            .join(""),
        });
      }
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
      if (pages > 20) throw new Error("too many pages");
    }

    expect(pages).toBeGreaterThan(2);
    expect(labels).toEqual(new Set(["2026-01-01 · message 0"]));

    const expected: { role: string; text: string }[] = [];
    for (let index = 0; index < 80; index += 1) {
      if (index === 10) continue;
      if (index === 20) {
        expected.push({ role: "user", text: "__oversized__" });
        continue;
      }
      if (index === 30) {
        expected.push(
          { role: "assistant", text: "before steer" },
          { role: "user", text: "steer words" },
          { role: "assistant", text: "after steer" },
        );
        continue;
      }
      expected.push({
        role: index % 2 === 0 ? "user" : "assistant",
        text: `message ${index}`,
      });
    }

    expect(flattened.map((message) => message.role)).toEqual(
      expected.map((message) => message.role),
    );
    expected.forEach((message, index) => {
      const actual = flattened[index];
      if (message.text === "__oversized__") {
        expect(actual.text).toContain("oversized ");
        expect(actual.text).toContain("[truncated: transcript message]");
        expect(actual.text).not.toContain("TAIL");
      } else {
        expect(actual.text).toBe(message.text);
      }
    });
  });
});
