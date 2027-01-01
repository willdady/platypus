import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import pg from "pg";
import {
  createScratchPostgres,
  type ScratchPostgres,
} from "../db/postgres.test-fixtures.ts";

const { mockGenerateText, mockOpenProvider } = vi.hoisted(() => ({
  mockGenerateText: vi.fn(),
  mockOpenProvider: vi.fn(),
}));

vi.mock("ai", () => ({ generateText: mockGenerateText }));
vi.mock("./provider.ts", async (importActual) => ({
  ...(await importActual<typeof import("./provider.ts")>()),
  openProvider: mockOpenProvider,
}));

// why: test-setup installs the fake db; this test needs the real pool
vi.unmock("../index.ts");
vi.unmock("../auth.ts");

type BackendModule = typeof import("../index.ts");
type MemoryDeleteService = typeof import("./memory-delete.ts");
type MemoryExtractionService = typeof import("./memory-extraction.ts");

let scratch: ScratchPostgres | undefined;
let pool: BackendModule["pool"];
let db: BackendModule["db"];
let deleteAllMemory: MemoryDeleteService["deleteAllMemory"];
let processMemoryExtractionBatch: MemoryExtractionService["processMemoryExtractionBatch"];
let holder: pg.Client;
let watcher: pg.Client;
let ready = false;

beforeAll(async () => {
  const activeScratch = await createScratchPostgres("memory_delete_2557");
  scratch = activeScratch;
  process.env.DATABASE_URL = activeScratch.url;
  ({ pool, db } = await import("../index.ts"));
  ({ deleteAllMemory } = await import("./memory-delete.ts"));
  ({ processMemoryExtractionBatch } = await import("./memory-extraction.ts"));
  holder = new pg.Client({ connectionString: activeScratch.url });
  watcher = new pg.Client({ connectionString: activeScratch.url });
  await holder.connect();
  await watcher.connect();
  ready = true;
});

afterAll(async () => {
  if (ready) {
    await pool.end();
    await holder.end();
    await watcher.end();
  }
  await scratch?.drop();
});

beforeEach(async () => {
  vi.clearAllMocks();
  mockOpenProvider.mockReturnValue({
    languageModel: vi.fn(() => ({ id: "model" })),
  });
  mockGenerateText.mockResolvedValue({ text: "unused" });
  await holder.query(`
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
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p1', 'org-1', 'P', 'OpenAI', 'k', '[]', 'm');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || 'ws-1', 'ws-1', 'provider', 'p1');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p1', 'Helper', 'Helps', 'm', 0);
    UPDATE "workspace"
      SET "memory_extraction_provider_id" = 'p1'
      WHERE "id" = 'ws-1';
    INSERT INTO "agent_session"
      ("id", "workspace_id", "agent_id", "memory_claim", "memory_extraction_status")
      VALUES ('s1', 'ws-1', 'agent-1', 'token-1', 'processing');
    INSERT INTO "agent_session_message"
      ("agent_session_id", "id", "parent_id", "role", "parts")
      VALUES
        ('s1', 'm0', NULL, 'user', '[{"type":"text","text":"hello"}]'::jsonb),
        ('s1', 'm1', 'm0', 'assistant', '[{"type":"text","text":"hi"}]'::jsonb);
    UPDATE "agent_session"
      SET "active_leaf_id" = 'm1', "memory_cursor_id" = 'm0'
      WHERE "id" = 's1';
    INSERT INTO "user_fact" ("id", "workspace_id", "text", "author")
      VALUES ('fact-1', 'ws-1', 'Old fact', 'user');
    INSERT INTO "agent_session_recap" ("agent_session_id", "recap", "covered_messages")
      VALUES ('s1', 'Old recap', '[]'::jsonb);
  `);
});

const waitForBlockedBy = async (
  call: Promise<unknown>,
): Promise<"blocked" | "ran" | "failed"> => {
  let watching = true;
  const waitForWaiter = async (): Promise<"blocked" | "ran"> => {
    while (watching) {
      const { rows } = await watcher.query<{ count: number }>(`
        SELECT count(*)::int AS count FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock'
      `);
      if (rows[0].count > 0) return "blocked";
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return "ran";
  };
  try {
    return await Promise.race([
      call.then(
        () => "ran" as const,
        () => "failed" as const,
      ),
      waitForWaiter(),
    ]);
  } finally {
    watching = false;
  }
};

describe("Delete all memory and a recap being written", () => {
  it("deletes a recap written while the job holds its Session row", async () => {
    await holder.query("BEGIN");
    let committed = false;
    try {
      // why: saveRecap refreshes the Session row under the claim before inserting the recap
      await holder.query(
        `UPDATE "agent_session"
            SET "memory_claimed_at" = now()
          WHERE "id" = 's1' AND "memory_claim" = 'token-1'`,
      );
      const deleting = deleteAllMemory(db, {
        workspaceId: "ws-1",
        ownerId: "u1",
      });

      expect(await waitForBlockedBy(deleting)).toBe("blocked");

      await holder.query(
        `INSERT INTO "agent_session_recap"
           ("agent_session_id", "recap", "covered_messages")
         VALUES ('s1', 'Late recap', '[]'::jsonb)
         ON CONFLICT ("agent_session_id") DO UPDATE
           SET "recap" = EXCLUDED."recap"`,
      );
      await holder.query("COMMIT");
      committed = true;
      await deleting;
    } finally {
      if (!committed) await holder.query("ROLLBACK").catch(() => {});
    }

    expect(
      (
        await watcher.query(
          `SELECT "recap" FROM "agent_session_recap" WHERE "agent_session_id" = 's1'`,
        )
      ).rows,
    ).toEqual([]);
    expect((await watcher.query(`SELECT "id" FROM "user_fact"`)).rows).toEqual(
      [],
    );
    expect(
      (
        await watcher.query(
          `SELECT "memory_claim", "memory_extraction_status",
                  "memory_cursor_id" = "active_leaf_id" AS cursor_is_leaf
             FROM "agent_session" WHERE "id" = 's1'`,
        )
      ).rows,
    ).toEqual([
      {
        memory_claim: null,
        memory_extraction_status: "completed",
        cursor_is_leaf: true,
      },
    ]);
  });

  it("does not save a recap or facts proposed while the job is calling the model", async () => {
    await holder.query(`
      UPDATE "agent_session"
         SET "last_turn_at" = now() - interval '2 hours',
             "run_heartbeat_at" = now() - interval '2 hours',
             "created_at" = now() - interval '3 hours',
             "memory_extraction_status" = 'pending',
             "memory_claim" = NULL,
             "memory_claimed_at" = NULL,
             "last_memory_processed_at" = NULL,
             "memory_cursor_id" = NULL
       WHERE "id" = 's1'
    `);
    let release!: (value: { text: string }) => void;
    const hanging = new Promise<{ text: string }>((resolve) => {
      release = resolve;
    });
    mockGenerateText.mockImplementationOnce(() => hanging);

    const job = processMemoryExtractionBatch();
    await vi.waitFor(() => expect(mockGenerateText).toHaveBeenCalledTimes(1));

    await deleteAllMemory(db, { workspaceId: "ws-1", ownerId: "u1" });
    release({
      text: [
        "<recap>",
        "Late recap",
        "</recap>",
        "<facts>",
        JSON.stringify([{ op: "add", text: "Late fact" }]),
        "</facts>",
      ].join("\n"),
    });
    await job;

    expect(
      (
        await watcher.query(
          `SELECT "recap" FROM "agent_session_recap" WHERE "agent_session_id" = 's1'`,
        )
      ).rows,
    ).toEqual([]);
    expect(
      (await watcher.query(`SELECT "id", "text" FROM "user_fact"`)).rows,
    ).toEqual([]);
    expect(
      (
        await watcher.query(
          `SELECT "memory_extraction_status", "memory_claim"
             FROM "agent_session" WHERE "id" = 's1'`,
        )
      ).rows,
    ).toEqual([{ memory_extraction_status: "completed", memory_claim: null }]);
  });

  it("deletes a recap and a fact written while the job holds the Workspace row", async () => {
    await holder.query("BEGIN");
    let committed = false;
    try {
      await holder.query(
        `SELECT "id" FROM "workspace" WHERE "id" = 'ws-1' FOR UPDATE`,
      );
      const deleting = deleteAllMemory(db, {
        workspaceId: "ws-1",
        ownerId: "u1",
      });

      expect(await waitForBlockedBy(deleting)).toBe("blocked");

      await holder.query(
        `INSERT INTO "agent_session_recap"
           ("agent_session_id", "recap", "covered_messages")
         VALUES ('s1', 'Late recap', '[]'::jsonb)
         ON CONFLICT ("agent_session_id") DO UPDATE
           SET "recap" = EXCLUDED."recap"`,
      );
      await holder.query(
        `INSERT INTO "user_fact" ("id", "workspace_id", "text", "author")
         VALUES ('fact-late', 'ws-1', 'Late fact', 'job')`,
      );
      await holder.query("COMMIT");
      committed = true;
      await deleting;
    } finally {
      if (!committed) await holder.query("ROLLBACK").catch(() => {});
    }

    expect(
      (
        await watcher.query(
          `SELECT "recap" FROM "agent_session_recap" WHERE "agent_session_id" = 's1'`,
        )
      ).rows,
    ).toEqual([]);
    expect((await watcher.query(`SELECT "id" FROM "user_fact"`)).rows).toEqual(
      [],
    );
  });
});
