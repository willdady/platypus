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
vi.unmock("../index.ts");
vi.unmock("../auth.ts");

type BackendModule = typeof import("../index.ts");
type MemoryExtractionService = typeof import("./memory-extraction.ts");

let scratch: ScratchPostgres;
let pool: BackendModule["pool"];
let client: pg.Client;
let processMemoryExtractionBatch: MemoryExtractionService["processMemoryExtractionBatch"];
let previousTz: string | undefined;
let ready = false;

beforeAll(async () => {
  previousTz = process.env.TZ;
  process.env.TZ = "Australia/Melbourne";
  scratch = await createScratchPostgres("memory_extraction_tz");
  process.env.DATABASE_URL = scratch.url;
  ({ pool } = await import("../index.ts"));
  ({ processMemoryExtractionBatch } = await import("./memory-extraction.ts"));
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
    INSERT INTO "provider"
      ("id", "workspace_id", "organization_id", "name", "provider_type", "api_key",
       "api_mode", "search_source", "modelIds", "memory_extraction_model_id")
      VALUES ('p-extract', 'ws-1', NULL, 'Extract', 'OpenAI', 'sk-test',
              'responses', 'native', '[]', 'gpt-4o-mini');
    UPDATE "workspace"
      SET "memory_extraction_provider_id" = 'p-extract'
      WHERE "id" = 'ws-1';
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('agent-1', 'ws-1', 'p-extract', 'Agent', 'Helps', 'gpt-4o-mini');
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
