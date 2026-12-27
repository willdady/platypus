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
import type { ConcreteModelId } from "@platypus/schemas";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import type { RunInput, RunStatus } from "../runs/types.ts";
import type { AgentSessionSink } from "../runs/sinks/agent-session-sink.ts";

type TestStreamParams = { input: RunInput; sink: AgentSessionSink };

const { holder, harness } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  harness: {
    calls: [] as RunInput[],
    impl: null as null | ((params: TestStreamParams) => Promise<Response>),
    statusFor: null as null | ((input: RunInput) => RunStatus),
  },
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("../runs/agent-runner.ts", () => ({
  agentRunner: {
    stream: (params: TestStreamParams) => harness.impl!(params),
  },
}));

// why: a fresh registry keeps beginStop from leaking into other test files
vi.mock("../runs/run-registry.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../runs/run-registry.ts")>();
  return { ...actual, runRegistry: new actual.RunRegistry() };
});

const { startNextTurnFromInbox, startWaitingInboxTurns } =
  await import("./agent-session-inbox.ts");
const { kickNextInboxTurn } = await import("./next-turn-kick.ts");
const { runRegistry } = await import("../runs/run-registry.ts");

let pg: PGlite;

const ORG = "org-1";
const WORKSPACE = "ws-1";
const OWNER = "u1";
const AGENT = "agent-1";
const SESSION = "session-1";

const plan = () => ({
  resolved: { agentId: AGENT, providerId: "p1", modelId: "m" },
  resolvedModelId: "m" as ConcreteModelId,
});

const assistantReply = (input: RunInput) => ({
  id: `reply-${input.turnId ?? "turn"}`,
  role: "assistant" as const,
  parts: [{ type: "text" as const, text: "Done." }],
});

const completeTurn = async (
  params: TestStreamParams,
  status: RunStatus,
): Promise<void> => {
  const { input, sink } = params;
  await sink.onStart({ runId: input.runId, messages: input.messages });
  await sink.onResolved({ runId: input.runId, plan: plan() });
  await sink.onFinish({
    runId: input.runId,
    status,
    messages: [...input.messages, assistantReply(input)],
    stats: {},
  });
};

const installImmediateStream = () => {
  harness.impl = async (params) => {
    harness.calls.push(params.input);
    await completeTurn(
      params,
      harness.statusFor?.(params.input) ?? "succeeded",
    );
    return new Response("stream");
  };
};

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('${OWNER}', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('${ORG}', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('${WORKSPACE}', '${ORG}', '${OWNER}', 'Support');
    INSERT INTO "provider"
      ("id", "workspace_id", "organization_id", "name", "provider_type", "api_key",
       "modelIds", "memory_extraction_model_id")
      VALUES ('p1', '${WORKSPACE}', NULL, 'Provider', 'OpenAI', 'key', '[]', 'm');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id")
      VALUES ('${AGENT}', '${WORKSPACE}', 'p1', 'Agent', 'Helps', 'm');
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
  harness.statusFor = null;
  harness.impl = null;
  installImmediateStream();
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

  it("kickNextInboxTurn starts no Turn and leaves the entry waiting", async () => {
    await seedSession();
    await addWaitingEntry("entry-1");

    kickNextInboxTurn({ agentSessionId: SESSION, workspaceId: WORKSPACE });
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
    const stoppingReads = vi.spyOn(runRegistry, "stopping", "get");

    await startWaitingInboxTurns();

    expect(stoppingReads).toHaveBeenCalledTimes(1);
    expect(harness.calls).toEqual([]);
    expect(await inboxRows()).toEqual([
      { id: "entry-1", state: "waiting" },
      { id: "entry-2", state: "waiting" },
    ]);
  });
});
