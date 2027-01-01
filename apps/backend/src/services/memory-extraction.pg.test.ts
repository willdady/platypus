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

vi.mock("ai", async (importActual) => ({
  ...(await importActual<typeof import("ai")>()),
  generateText: mockGenerateText,
}));
vi.mock("./provider.ts", async (importActual) => ({
  ...(await importActual<typeof import("./provider.ts")>()),
  openProvider: mockOpenProvider,
}));
vi.unmock("../index.ts");
vi.unmock("../auth.ts");

type BackendModule = typeof import("../index.ts");
type MemoryExtractionService = typeof import("./memory-extraction.ts");
type UserFactService = typeof import("./user-fact.ts");
type WorkspaceTransferService = typeof import("./workspace-transfer.ts");
type TransactionModule = typeof import("../db/transaction.ts");

let scratch: ScratchPostgres;
let pool: BackendModule["pool"];
let db: BackendModule["db"];
let client: pg.Client;
let processMemoryExtractionBatch: MemoryExtractionService["processMemoryExtractionBatch"];
let deleteUserFact: UserFactService["deleteUserFact"];
let updateUserFact: UserFactService["updateUserFact"];
let applyWorkspaceTransfer: WorkspaceTransferService["applyWorkspaceTransfer"];
let transactionWithFollowUp: TransactionModule["transactionWithFollowUp"];
let previousTz: string | undefined;
let ready = false;

beforeAll(async () => {
  previousTz = process.env.TZ;
  process.env.TZ = "Australia/Melbourne";
  scratch = await createScratchPostgres("memory_extraction_tz");
  process.env.DATABASE_URL = scratch.url;
  ({ pool, db } = await import("../index.ts"));
  ({ processMemoryExtractionBatch } = await import("./memory-extraction.ts"));
  ({ deleteUserFact, updateUserFact } = await import("./user-fact.ts"));
  ({ applyWorkspaceTransfer } = await import("./workspace-transfer.ts"));
  ({ transactionWithFollowUp } = await import("../db/transaction.ts"));
  client = new pg.Client({ connectionString: scratch.url });
  await client.connect();
  ready = true;
});

afterAll(async () => {
  try {
    if (ready) {
      await pool.end();
      await client.end();
      await scratch.drop();
    }
  } finally {
    if (previousTz === undefined) delete process.env.TZ;
    else process.env.TZ = previousTz;
  }
});

beforeEach(async () => {
  vi.clearAllMocks();
  mockOpenProvider.mockReturnValue({
    languageModel: vi.fn(() => ({ id: "model" })),
  });
  mockGenerateText.mockResolvedValue({ text: "Updated recap" });
  await client.query(`
    DELETE FROM "agent_session";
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
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "api_mode", "search_source", "modelIds", "memory_extraction_model_id")
      VALUES ('p-extract', 'org-1', 'Extract', 'OpenAI', 'sk-test', 'responses', 'native', '[]', 'gpt-4o-mini');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-extract' || '-' || 'ws-1', 'ws-1', 'provider', 'p-extract');
    UPDATE "workspace"
      SET "memory_extraction_provider_id" = 'p-extract'
      WHERE "id" = 'ws-1';
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p-extract', 'Agent', 'Helps', 'gpt-4o-mini', 0);
  `);
});

type SeedOptions = {
  lastTurnMinutesAgo?: number;
  runHeartbeatMinutesAgo?: number;
  memoryExtractionStatus?: string;
  memoryAttempts?: number;
  memoryClaim?: string | null;
  memoryClaimedMinutesAgo?: number | null;
  lastMemoryProcessedMinutesAgo?: number | null;
  memoryCursorId?: string | null;
};

const seedConversation = async (
  id: string,
  {
    lastTurnMinutesAgo = 120,
    runHeartbeatMinutesAgo = 120,
    memoryExtractionStatus = "pending",
    memoryAttempts = 0,
    memoryClaim = null,
    memoryClaimedMinutesAgo = null,
    lastMemoryProcessedMinutesAgo = null,
    memoryCursorId = null,
  }: SeedOptions = {},
) => {
  await client.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status",
        "last_turn_at", "run_heartbeat_at", "created_at",
        "memory_extraction_status", "memory_attempts", "memory_claim",
        "memory_claimed_at", "last_memory_processed_at")
     VALUES ($1, 'ws-1', 'agent-1', 'succeeded',
             now() - make_interval(mins => $2),
             now() - make_interval(mins => $3),
             now() - interval '3 hours',
             $4, $5, $6,
             CASE WHEN $7::int IS NULL THEN NULL
                  ELSE now() - make_interval(mins => $7::int) END,
             CASE WHEN $8::int IS NULL THEN NULL
                  ELSE now() - make_interval(mins => $8::int) END)`,
    [
      id,
      lastTurnMinutesAgo,
      runHeartbeatMinutesAgo,
      memoryExtractionStatus,
      memoryAttempts,
      memoryClaim,
      memoryClaimedMinutesAgo,
      lastMemoryProcessedMinutesAgo,
    ],
  );
  await client.query(
    `INSERT INTO "agent_session_message"
       ("agent_session_id", "id", "parent_id", "role", "parts", "created_at")
     VALUES
       ($1, $2, NULL, 'user', $3::jsonb, now() - interval '3 hours'),
       ($1, $4, $2, 'assistant', $5::jsonb, now() - interval '3 hours')`,
    [
      id,
      `${id}:0`,
      JSON.stringify([{ type: "text", text: "question" }]),
      `${id}:1`,
      JSON.stringify([{ type: "text", text: "answer" }]),
    ],
  );
  await client.query(
    `UPDATE "agent_session"
     SET "active_leaf_id" = $2, "memory_cursor_id" = $3
     WHERE "id" = $1`,
    [id, `${id}:1`, memoryCursorId],
  );
};

const sessionRow = async (id: string) =>
  (
    await client.query<{
      memory_extraction_status: string;
      memory_claim: string | null;
    }>(
      `SELECT "memory_extraction_status", "memory_claim"
         FROM "agent_session" WHERE "id" = $1`,
      [id],
    )
  ).rows[0];

const reply = (recap: string, facts?: unknown): string => {
  const factsSection =
    facts === undefined
      ? ""
      : `\n<facts>\n${typeof facts === "string" ? facts : JSON.stringify(facts)}\n</facts>`;
  return `<recap>\n${recap}\n</recap>${factsSection}`;
};

const waitForBlockedBy = async (
  call: Promise<unknown>,
): Promise<"blocked" | "ran" | "failed"> => {
  const { rows } = await client.query<{ pid: number }>(
    "SELECT pg_backend_pid() AS pid",
  );
  const pid = rows[0].pid;
  let watching = true;
  const waitForWaiter = async (): Promise<"blocked" | "ran"> => {
    while (watching) {
      const { rows: waiting } = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM pg_stat_activity
           WHERE $1 = ANY(pg_blocking_pids(pid))`,
        [pid],
      );
      if (waiting[0].count > 0) return "blocked";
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

const factRows = async () =>
  (
    await client.query<{
      id: string;
      text: string;
      author: string;
      agent_session_id: string | null;
    }>(
      `SELECT "id", "text", "author", "agent_session_id"
         FROM "user_fact" ORDER BY "id"`,
    )
  ).rows;

const messageFactsReadAt = async (messageId: string) =>
  (
    await client.query<{ memory_facts_read_at: Date | null }>(
      `SELECT "memory_facts_read_at" FROM "agent_session_message"
         WHERE "agent_session_id" = 's1' AND "id" = $1`,
      [messageId],
    )
  ).rows[0]?.memory_facts_read_at ?? null;

describe("processMemoryExtractionBatch timezone handling", () => {
  it("does not process a Session active 30 minutes ago when TZ is ahead of UTC", async () => {
    expect(new Date().getTimezoneOffset()).toBeLessThan(0);
    await seedConversation("active", {
      lastTurnMinutesAgo: 30,
      runHeartbeatMinutesAgo: 30,
    });

    await processMemoryExtractionBatch();

    expect(mockGenerateText).not.toHaveBeenCalled();
    expect(await sessionRow("active")).toMatchObject({
      memory_extraction_status: "pending",
    });
  });

  it("does not take over a claim 5 minutes old when TZ is ahead of UTC", async () => {
    expect(new Date().getTimezoneOffset()).toBeLessThan(0);
    await seedConversation("claimed", {
      lastTurnMinutesAgo: 120,
      runHeartbeatMinutesAgo: 120,
      memoryExtractionStatus: "processing",
      memoryAttempts: 1,
      memoryClaim: "live-claim",
      memoryClaimedMinutesAgo: 5,
      lastMemoryProcessedMinutesAgo: 120,
      memoryCursorId: "claimed:0",
    });

    await processMemoryExtractionBatch();

    expect(mockGenerateText).not.toHaveBeenCalled();
    expect(await sessionRow("claimed")).toMatchObject({
      memory_extraction_status: "processing",
      memory_claim: "live-claim",
    });
  });
});

describe("processMemoryExtractionBatch fact changes under concurrency", () => {
  it("drops fact proposals when a fact is deleted while the job waits on the Workspace lock", async () => {
    await seedConversation("s1");
    await client.query(
      `INSERT INTO "user_fact" ("id", "workspace_id", "text", "author", "agent_session_id")
       VALUES ('fact-1', 'ws-1', 'Old fact', 'job', 's1')`,
    );
    let release!: (value: { text: string }) => void;
    const hanging = new Promise<{ text: string }>((resolve) => {
      release = resolve;
    });
    mockGenerateText.mockImplementationOnce(() => hanging);

    const job = processMemoryExtractionBatch();
    await vi.waitFor(() => expect(mockGenerateText).toHaveBeenCalledTimes(1));

    await client.query("BEGIN");
    await client.query(
      `SELECT "id" FROM "workspace" WHERE "id" = 'ws-1' FOR UPDATE`,
    );
    release({
      text: reply("Updated recap", [
        { op: "add", text: "Should not be added" },
        { op: "update", id: "fact-1", text: "Should not change" },
      ]),
    });
    try {
      expect(await waitForBlockedBy(job)).toBe("blocked");
      await client.query(`DELETE FROM "user_fact" WHERE "id" = 'fact-1'`);
      await client.query(
        `UPDATE "agent_session_message"
           SET "memory_facts_read_at" = now()
           WHERE "agent_session_id" = 's1'`,
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
    await job;

    expect(await factRows()).toEqual([]);
    expect(await messageFactsReadAt("s1:0")).toBeInstanceOf(Date);
    expect(await sessionRow("s1")).toMatchObject({
      memory_extraction_status: "completed",
    });
    expect(
      (
        await client.query<{ recap: string }>(
          `SELECT "recap" FROM "agent_session_recap" WHERE "agent_session_id" = 's1'`,
        )
      ).rows[0]?.recap,
    ).toBe("Updated recap");
  });

  it("drops proposals after deleteUserFact deletes a linked fact while the job runs", async () => {
    await seedConversation("s1");
    await client.query(
      `INSERT INTO "user_fact" ("id", "workspace_id", "text", "author", "agent_session_id")
       VALUES ('fact-1', 'ws-1', 'Old fact', 'job', 's1')`,
    );
    let release!: (value: { text: string }) => void;
    const hanging = new Promise<{ text: string }>((resolve) => {
      release = resolve;
    });
    mockGenerateText.mockImplementationOnce(() => hanging);

    const job = processMemoryExtractionBatch();
    await vi.waitFor(() => expect(mockGenerateText).toHaveBeenCalledTimes(1));
    await deleteUserFact(db, { workspaceId: "ws-1", ownerId: "u1" }, "fact-1");
    release({
      text: reply("Updated recap", [
        { op: "add", text: "Should not be added" },
        { op: "remove", id: "fact-1" },
      ]),
    });
    await job;

    expect(await factRows()).toEqual([]);
    expect(await messageFactsReadAt("s1:0")).toBeInstanceOf(Date);
    expect(
      (
        await client.query<{ recap: string }>(
          `SELECT "recap" FROM "agent_session_recap" WHERE "agent_session_id" = 's1'`,
        )
      ).rows[0]?.recap,
    ).toBe("Updated recap");
  });

  it("never changes or removes a fact the User edits while the job runs", async () => {
    await seedConversation("s1");
    await client.query(
      `INSERT INTO "user_fact" ("id", "workspace_id", "text", "author", "agent_session_id")
       VALUES ('fact-1', 'ws-1', 'Old fact', 'job', 's1')`,
    );
    let release!: (value: { text: string }) => void;
    const hanging = new Promise<{ text: string }>((resolve) => {
      release = resolve;
    });
    mockGenerateText.mockImplementationOnce(() => hanging);
    // why: the edit makes the job ask again with the facts as they now are
    mockGenerateText.mockResolvedValueOnce({
      text: reply("Updated recap", [
        { op: "update", id: "fact-1", text: "Job edit" },
        { op: "remove", id: "fact-1" },
        { op: "add", text: "Fresh fact" },
      ]),
    });

    const job = processMemoryExtractionBatch();
    await vi.waitFor(() => expect(mockGenerateText).toHaveBeenCalledTimes(1));
    await updateUserFact(db, { workspaceId: "ws-1", ownerId: "u1" }, "fact-1", {
      text: "User edit",
    });
    release({
      text: reply("Updated recap", [
        { op: "update", id: "fact-1", text: "Job edit" },
        { op: "remove", id: "fact-1" },
        { op: "add", text: "Fresh fact" },
      ]),
    });
    await job;

    expect(mockGenerateText).toHaveBeenCalledTimes(2);

    expect(await factRows()).toEqual(
      expect.arrayContaining([
        {
          id: "fact-1",
          text: "User edit",
          author: "user",
          agent_session_id: "s1",
        },
        {
          id: expect.any(String) as unknown,
          text: "Fresh fact",
          author: "job",
          agent_session_id: "s1",
        },
      ]),
    );
    expect(await factRows()).toHaveLength(2);
  });

  it("never offers messages written before a history-keeping transfer for facts", async () => {
    await client.query(`
      INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
        VALUES ('admin', 'Ada', 'ada@example.com', true, now(), now()),
               ('u2', 'Nina', 'nina@example.com', true, now(), now());
      INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role")
        VALUES ('m-admin', 'org-1', 'admin', 'admin'),
               ('m-u1', 'org-1', 'u1', 'member'),
               ('m-u2', 'org-1', 'u2', 'member');
    `);
    await seedConversation("s1");
    await client.query(
      `UPDATE "agent_session_message"
         SET "parts" = $1::jsonb
         WHERE "agent_session_id" = 's1' AND "id" = 's1:0'`,
      [JSON.stringify([{ type: "text", text: "BEFORE OLD" }])],
    );

    await transactionWithFollowUp(db, (tx) =>
      applyWorkspaceTransfer(tx, {
        orgId: "org-1",
        workspaceId: "ws-1",
        newOwnerId: "u2",
        keepHistory: true,
        transferredBy: "admin",
      }),
    );

    await client.query(
      `INSERT INTO "agent_session_message"
         ("agent_session_id", "id", "parent_id", "role", "parts", "created_at")
       VALUES ('s1', 's1:2', 's1:1', 'user', $1::jsonb, now()),
              ('s1', 's1:3', 's1:2', 'assistant', $2::jsonb, now())`,
      [
        JSON.stringify([{ type: "text", text: "AFTER NEW" }]),
        JSON.stringify([{ type: "text", text: "after answer" }]),
      ],
    );
    await client.query(`
      UPDATE "agent_session"
        SET "active_leaf_id" = 's1:3',
            "last_turn_at" = now() - interval '2 hours',
            "run_heartbeat_at" = now() - interval '2 hours',
            "created_at" = now() - interval '3 hours',
            "memory_cursor_id" = NULL,
            "memory_extraction_status" = 'pending',
            "last_memory_processed_at" = NULL,
            "memory_attempts" = 0
        WHERE "id" = 's1'
    `);

    expect(await messageFactsReadAt("s1:0")).toBeInstanceOf(Date);
    expect(await messageFactsReadAt("s1:1")).toBeInstanceOf(Date);
    expect(await messageFactsReadAt("s1:2")).toBeNull();

    mockGenerateText.mockResolvedValueOnce({ text: reply("Updated recap") });
    await processMemoryExtractionBatch();

    expect(mockGenerateText).toHaveBeenCalledTimes(1);
    const prompt = (mockGenerateText.mock.calls[0] as [{ prompt: string }])[0]
      .prompt;
    const unread =
      /<unread-user-messages>\n([\s\S]*?)\n<\/unread-user-messages>/.exec(
        prompt,
      )?.[1];
    expect(unread).toBe("user: AFTER NEW");
    expect(unread).not.toContain("BEFORE OLD");
    expect(await messageFactsReadAt("s1:0")).toBeInstanceOf(Date);
    expect(await messageFactsReadAt("s1:2")).toBeInstanceOf(Date);
  });

  it("drops fact proposals when the Workspace Owner changes while the job runs", async () => {
    await seedConversation("s1");
    await client.query(
      `INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
       VALUES ('u2', 'Nina', 'nina@example.com', true, now(), now())`,
    );
    let release!: (value: { text: string }) => void;
    const hanging = new Promise<{ text: string }>((resolve) => {
      release = resolve;
    });
    mockGenerateText.mockImplementationOnce(() => hanging);

    const job = processMemoryExtractionBatch();
    await vi.waitFor(() => expect(mockGenerateText).toHaveBeenCalledTimes(1));
    await client.query(
      `UPDATE "workspace" SET "owner_id" = 'u2' WHERE "id" = 'ws-1'`,
    );
    release({
      text: reply("Updated recap", [
        { op: "add", text: "Not for the new Owner" },
      ]),
    });
    await job;

    expect(await factRows()).toEqual([]);
    expect(await messageFactsReadAt("s1:0")).toBeInstanceOf(Date);
    expect(
      (
        await client.query<{ recap: string }>(
          `SELECT "recap" FROM "agent_session_recap" WHERE "agent_session_id" = 's1'`,
        )
      ).rows[0]?.recap,
    ).toBe("Updated recap");
  });
});
