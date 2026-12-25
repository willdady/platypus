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
import { ConflictError } from "../errors.ts";

const { holder } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("./agent-session-summary.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./agent-session-summary.ts")>()),
  afterTurn: vi.fn(),
}));

const { archiveAgent } = await import("./agent.ts");
const { AgentSessionSink } =
  await import("../runs/sinks/agent-session-sink.ts");

const orgId = "org-1";
const workspaceId = "ws-1";

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  await pg.exec(`
    DELETE FROM "agent_session_message";
    DELETE FROM "agent_session";
    DELETE FROM "trigger";
    DELETE FROM "agent";
    DELETE FROM "provider";
    DELETE FROM "workspace";
    DELETE FROM "organization";
    DELETE FROM "user";
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('${orgId}', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('${workspaceId}', '${orgId}', 'u1', 'Support');
    INSERT INTO "provider" ("id", "workspace_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', '${workspaceId}', 'P', 'openai', 'k', 'm', '[]');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-1', '${workspaceId}', 'p1', 'Helper', 'Helps', 'm');
  `);
});

const settle = <T>(promise: Promise<T>) =>
  promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );

describe("archiving and claiming a turn at the same moment", () => {
  it("cannot both succeed, and whichever loses writes nothing", async () => {
    const message = {
      id: "u1",
      role: "user" as const,
      parts: [{ type: "text" as const, text: "Hi" }],
    };

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await pg.exec(`
        UPDATE "agent" SET "archived_at" = NULL WHERE "id" = 'agent-1';
        DELETE FROM "agent_session_message";
        DELETE FROM "agent_session";
      `);
      const sink = new AgentSessionSink({
        orgId,
        workspaceId,
        ownerId: "u1",
        message,
        parentId: null,
        agentId: "agent-1",
      });

      const [archived, claimed] = await Promise.all([
        settle(
          archiveAgent(
            { kind: "workspace", ctx: { orgId, workspaceId } },
            "agent-1",
          ),
        ),
        settle(sink.onStart({ runId: "chat-1", messages: [message] })),
      ]);

      expect(Number(archived.ok) + Number(claimed.ok)).toBe(1);

      const { rows } = await pg.query<{
        archived_at: Date | null;
      }>(`SELECT "archived_at" FROM "agent" WHERE "id" = 'agent-1'`);
      const sessions = await pg.query<{ status: string }>(
        `SELECT "status" FROM "agent_session"`,
      );

      if (archived.ok) {
        expect(rows[0]?.archived_at).not.toBeNull();
        expect(sessions.rows).toEqual([]);
        expect(claimed.ok).toBe(false);
        if (!claimed.ok) expect(claimed.error).toBeInstanceOf(ConflictError);
      } else {
        expect(claimed.ok).toBe(true);
        expect(rows[0]?.archived_at).toBeNull();
        expect(sessions.rows.map((s) => s.status)).toEqual(["running"]);
        expect(archived.error).toBeInstanceOf(ConflictError);
        await sink.onFinish({
          runId: "chat-1",
          status: "cancelled",
          messages: [],
          stats: {},
        });
      }
    }
  }, 60_000);
});
