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
import type { WorkspaceScope } from "../scope.ts";

const { holder, mockStream, mockLoadSummaries } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  mockStream: vi.fn(),
  mockLoadSummaries: vi.fn<() => Promise<unknown[]>>(),
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("../runs/agent-runner.ts", () => ({
  agentRunner: { stream: mockStream },
}));

vi.mock("./agent-session-summary.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./agent-session-summary.ts")>()),
  loadAgentSessionSummaries: () => mockLoadSummaries(),
}));

const { startTurn } = await import("./turn-start.ts");
const { runRegistry } = await import("../runs/run-registry.ts");
const { ConflictError } = await import("../errors.ts");

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u1', 'Jane', 'jane@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "api_mode", "search_source", "modelIds", "memory_extraction_model_id")
      VALUES ('p-extract', 'org-1', 'Extract', 'OpenAI', 'sk-test', 'responses', 'native', '[]', 'gpt-4o-mini');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-extract' || '-' || 'ws-1', 'ws-1', 'provider', 'p-extract');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p-extract', 'Agent', 'Helps', 'gpt-4o-mini', 0);
    UPDATE "workspace"
      SET "memory_extraction_provider_id" = 'p-extract'
      WHERE "id" = 'ws-1';
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  vi.useRealTimers();
  mockStream.mockResolvedValue(new Response("ok"));
  mockLoadSummaries.mockResolvedValue([]);
  await pg.exec(`
    DELETE FROM "agent_session";
    UPDATE "workspace"
      SET "memory_extraction_provider_id" = 'p-extract'
      WHERE "id" = 'ws-1';
  `);
});

afterEach(() => {
  vi.useRealTimers();
});

const userScope = (): WorkspaceScope => ({
  principal: { kind: "user", userId: "u1", name: "Jane" },
  orgId: "org-1",
  workspaceId: "ws-1",
  isWorkspaceOwner: true,
});

const seedSession = async (
  id: string,
  {
    lastTurnAt = "2026-05-01T12:00:00.000Z",
    recap,
    messages = [],
    memoryExtractionStatus = "pending",
    memoryClaim = null,
    memoryClaimedAt = null,
  }: {
    lastTurnAt?: string;
    recap?: string;
    messages?: { id: string; role: "user" | "assistant"; text: string }[];
    memoryExtractionStatus?: string;
    memoryClaim?: string | null;
    memoryClaimedAt?: string | null;
  } = {},
) => {
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "last_turn_at",
        "memory_extraction_status", "memory_claim", "memory_claimed_at")
     VALUES ($1, 'ws-1', 'agent-1', $2, $3, $4, $5)`,
    [id, lastTurnAt, memoryExtractionStatus, memoryClaim, memoryClaimedAt],
  );
  let parentId: string | null = null;
  for (const message of messages) {
    await pg.query(
      `INSERT INTO "agent_session_message"
         ("agent_session_id", "id", "parent_id", "role", "parts")
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [
        id,
        message.id,
        parentId,
        message.role,
        JSON.stringify([{ type: "text", text: message.text }]),
      ],
    );
    parentId = message.id;
  }
  if (parentId) {
    await pg.query(
      `UPDATE "agent_session" SET "active_leaf_id" = $2 WHERE "id" = $1`,
      [id, parentId],
    );
  }
  if (recap !== undefined) {
    await pg.query(
      `INSERT INTO "agent_session_recap"
         ("agent_session_id", "recap", "covered_messages")
       VALUES ($1, $2, '[]')`,
      [id, recap],
    );
  }
};

const startFirstTurn = (
  agentSessionId: string,
  options: {
    scope?: WorkspaceScope;
    caller?: "owner" | "a2a";
  } = {},
) =>
  startTurn({
    scope: options.scope ?? userScope(),
    agentSessionId,
    request: {
      trigger: "submit",
      agentId: "agent-1",
      message: {
        id: `${agentSessionId}:u1`,
        role: "user",
        parts: [{ type: "text", text: "hello" }],
      },
      parentId: null,
    },
    includeMemories: true,
    origin: "http://x",
    caller: options.caller ?? "owner",
  });

const snapshotOfLastRun = () => {
  const input = (mockStream.mock.calls.at(-1)?.[0] as { input: RunInput })
    .input;
  return input.memorySnapshot
    ? (JSON.parse(input.memorySnapshot) as {
        facts: unknown[];
        recaps: Array<{
          agentSessionId: string;
          date: string;
          text: string;
          excerpt?: boolean;
        }>;
      })
    : null;
};

describe("the first message of a new Session", () => {
  it("uses the previous Session's recap without waiting when it has no live claim", async () => {
    await seedSession("prev", {
      lastTurnAt: "2026-05-01T12:00:00.000Z",
      recap: "Previous recap",
      memoryExtractionStatus: "completed",
    });

    await startFirstTurn("new-1");

    const snapshot = snapshotOfLastRun();
    expect(snapshot?.recaps).toEqual([
      {
        agentSessionId: "prev",
        date: "2026-05-01",
        text: "Previous recap",
      },
    ]);
  });

  it("adds an excerpt first, counting as one of the five recaps", async () => {
    for (let index = 1; index <= 5; index += 1) {
      await seedSession(`older-${index}`, {
        lastTurnAt: `2026-04-0${index}T12:00:00.000Z`,
        recap: `Older recap ${index}`,
        memoryExtractionStatus: "completed",
      });
    }
    await seedSession("prev", {
      lastTurnAt: "2026-05-01T12:00:00.000Z",
      messages: [
        { id: "prev:m1", role: "user", text: "first question" },
        { id: "prev:m2", role: "assistant", text: "last answer" },
      ],
    });

    await startFirstTurn("new-1");

    const snapshot = snapshotOfLastRun();
    expect(snapshot?.recaps).toHaveLength(5);
    expect(snapshot?.recaps[0]).toEqual({
      agentSessionId: "prev",
      date: "2026-05-01",
      text: "user: first question\n\nassistant: last answer",
      excerpt: true,
    });
    expect(snapshot?.recaps.map((recap) => recap.agentSessionId)).toEqual([
      "prev",
      "older-5",
      "older-4",
      "older-3",
      "older-2",
    ]);
  });

  it("waits for a live claim to finish, then uses the new recap", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-05-02T12:00:00.000Z"));
    await seedSession("prev", {
      lastTurnAt: "2026-05-01T12:00:00.000Z",
      memoryExtractionStatus: "processing",
      memoryClaim: "live-claim",
      memoryClaimedAt: "2026-05-02T12:00:00.000Z",
    });

    const turn = startFirstTurn("new-1");
    await vi.advanceTimersByTimeAsync(0);
    expect(mockStream).not.toHaveBeenCalled();

    await pg.query(
      `UPDATE "agent_session"
       SET "memory_extraction_status" = 'completed', "memory_claim" = NULL
       WHERE "id" = 'prev'`,
    );
    await pg.query(
      `INSERT INTO "agent_session_recap"
         ("agent_session_id", "recap", "covered_messages")
       VALUES ('prev', 'Fresh recap', '[]')`,
    );
    await vi.advanceTimersByTimeAsync(250);
    await turn;

    expect(snapshotOfLastRun()?.recaps[0]).toMatchObject({
      agentSessionId: "prev",
      text: "Fresh recap",
    });
  });

  it("stops waiting when the Session is cancelled", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-05-02T12:00:00.000Z"));
    await seedSession("prev", {
      memoryExtractionStatus: "processing",
      memoryClaim: "live-claim",
      memoryClaimedAt: "2026-05-02T12:00:00.000Z",
    });

    const turn = startFirstTurn("new-1").catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(runRegistry.hasPending("new-1", "ws-1")).toBe(true);
    expect(runRegistry.cancelPending("new-1", "ws-1")).toBe(true);

    expect(await turn).toBeInstanceOf(ConflictError);
    expect(mockStream).not.toHaveBeenCalled();
  });

  it("stops a Turn cancelled while its Transcript summaries are loading", async () => {
    const loading = Promise.withResolvers<void>();
    const summaries = Promise.withResolvers<never[]>();
    mockLoadSummaries.mockImplementationOnce(() => {
      loading.resolve();
      return summaries.promise;
    });

    const turn = startFirstTurn("new-1").catch((error: unknown) => error);
    await loading.promise;
    expect(runRegistry.hasPending("new-1", "ws-1")).toBe(true);
    expect(runRegistry.cancelPending("new-1", "ws-1")).toBe(true);
    summaries.resolve([]);

    const error = await turn;
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as Error).message).toBe("Run 'new-1' cancelled");
    expect(mockStream).not.toHaveBeenCalled();
    expect(runRegistry.has("new-1")).toBe(false);
  });

  it("never waits or adds an excerpt for an A2A Session", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-05-02T12:00:00.000Z"));
    await seedSession("prev", {
      messages: [{ id: "prev:m1", role: "assistant", text: "old text" }],
      memoryExtractionStatus: "processing",
      memoryClaim: "live-claim",
      memoryClaimedAt: "2026-05-02T12:00:00.000Z",
    });

    await startFirstTurn("a2a-new", {
      caller: "a2a",
      scope: {
        ...userScope(),
        principal: {
          kind: "a2a",
          endpointId: "ep-1",
          tokenId: "tok-1",
          name: "Client",
          onBehalfOfUserId: "u1",
        },
      },
    });

    expect(Date.now()).toBe(new Date("2026-05-02T12:00:00.000Z").getTime());
    expect(snapshotOfLastRun()?.recaps).toEqual([]);
  });

  it("never waits or adds an excerpt on a later message in an existing Session", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-05-02T12:00:00.000Z"));
    await seedSession("prev", {
      lastTurnAt: "2026-05-01T12:00:00.000Z",
      messages: [{ id: "prev:m1", role: "assistant", text: "old text" }],
      memoryExtractionStatus: "processing",
      memoryClaim: "live-claim",
      memoryClaimedAt: "2026-05-02T12:00:00.000Z",
    });
    await seedSession("existing", {
      lastTurnAt: "2026-05-02T11:00:00.000Z",
    });

    await startFirstTurn("existing");

    expect(Date.now()).toBe(new Date("2026-05-02T12:00:00.000Z").getTime());
    expect(snapshotOfLastRun()?.recaps).toEqual([]);
  });
});
