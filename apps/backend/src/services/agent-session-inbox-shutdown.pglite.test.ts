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
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import type { RunInput } from "../runs/types.ts";

const { holder, harness } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  harness: { calls: [] as RunInput[] },
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("../runs/agent-runner.ts", () => ({
  agentRunner: {
    stream: ({ input }: { input: RunInput }) => {
      harness.calls.push(input);
      return Promise.resolve(new Response("stream"));
    },
  },
}));

// why: a fresh registry keeps beginStop from leaking into other test files
vi.mock("../runs/run-registry.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../runs/run-registry.ts")>();
  return { ...actual, runRegistry: new actual.RunRegistry() };
});

const { inboxChanged, startWaitingInboxTurns } =
  await import("./agent-session-inbox.ts");
const { startNextTurnFromInbox } =
  await import("./agent-session-inbox-start.ts");
const { runRegistry } = await import("../runs/run-registry.ts");

let pg: PGlite;

const ORG = "org-1";
const WORKSPACE = "ws-1";
const OWNER = "u1";
const AGENT = "agent-1";
const SESSION = "session-1";

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('${OWNER}', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('${ORG}', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('${WORKSPACE}', '${ORG}', '${OWNER}', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p1', '${ORG}', 'Provider', 'OpenAI', 'key', '[]', 'm');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || '${WORKSPACE}', '${WORKSPACE}', 'provider', 'p1');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('${AGENT}', '${WORKSPACE}', 'p1', 'Agent', 'Helps', 'm', 0);
  `);
}, 60_000);

afterAll(() => pg.close());

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(async () => {
  vi.clearAllMocks();
  await pg.exec(`DELETE FROM "agent_session"`);
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  harness.calls = [];
  runRegistry.beginStop();
});

const seedSession = async (id = SESSION) => {
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status", "run_claim", "run_heartbeat_at")
     VALUES ($1, $2, $3, 'succeeded', NULL, now())`,
    [id, WORKSPACE, AGENT],
  );
};

const addWaitingEntry = async (id: string, sessionId = SESSION) => {
  await pg.query(
    `INSERT INTO "agent_session_inbox"
       ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
     VALUES ($1, $2, 1, 'user', 'queue', '[{"type":"text","text":"hi"}]'::jsonb, 'waiting')`,
    [sessionId, id],
  );
};

const inboxRows = async () =>
  (
    await pg.query<{ id: string; state: string }>(
      `SELECT "id", "state" FROM "agent_session_inbox" ORDER BY "id"`,
    )
  ).rows;

describe("Inbox turns while shutting down", () => {
  it("startNextTurnFromInbox starts no Turn and leaves the entry waiting", async () => {
    await seedSession();
    await addWaitingEntry("entry-1");

    const outcome = await startNextTurnFromInbox({
      agentSessionId: SESSION,
      workspaceId: WORKSPACE,
    });

    expect(outcome).toBe("none");
    expect(harness.calls).toEqual([]);
    expect(await inboxRows()).toEqual([{ id: "entry-1", state: "waiting" }]);
  });

  it("inboxChanged starts no Turn and leaves the entry waiting", async () => {
    await seedSession();
    await addWaitingEntry("entry-1");

    inboxChanged({ agentSessionId: SESSION, workspaceId: WORKSPACE });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    expect(harness.calls).toEqual([]);
    expect(await inboxRows()).toEqual([{ id: "entry-1", state: "waiting" }]);
  });

  it("startWaitingInboxTurns starts no Turn and leaves entries waiting without querying", async () => {
    await seedSession("session-1");
    await seedSession("session-2");
    await addWaitingEntry("entry-1", "session-1");
    await addWaitingEntry("entry-2", "session-2");
    const selectDistinct = vi.spyOn(holder.db!, "selectDistinct");

    await startWaitingInboxTurns();

    expect(selectDistinct).not.toHaveBeenCalled();
    expect(harness.calls).toEqual([]);
    expect(await inboxRows()).toEqual([
      { id: "entry-1", state: "waiting" },
      { id: "entry-2", state: "waiting" },
    ]);
  });
});
