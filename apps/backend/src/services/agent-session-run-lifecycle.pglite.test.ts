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
import { asc, eq } from "drizzle-orm";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import {
  a2aTask,
  agentSession,
  agentSessionInbox,
  agentSessionMessage,
  agentSessionTurn,
} from "../db/schema.ts";
import { ConflictError } from "../errors.ts";
import type { PlatypusUIMessage } from "../types.ts";

const { holder, startNextTurnFromInbox } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  startNextTurnFromInbox: vi.fn(),
}));
vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));
vi.mock("./agent-session-inbox-start.ts", () => ({ startNextTurnFromInbox }));

const { claimSessionRun, endTransferredTaskRuns, recoverStuckAgentSessions } =
  await import("./agent-session-run-lifecycle.ts");
const { deleteMessage } = await import("./agent-session-messages.ts");
type ClaimInput = Parameters<typeof claimSessionRun>[0];
const { runRegistry } = await import("../runs/run-registry.ts");
const { startRun } = await import("../runs/run-lifecycle.ts");

const T0 = new Date("2026-08-30T12:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

let pg: PGlite;
beforeAll(async () => {
  pg = await migratedPglite();
  await pg.exec("SET session_replication_role = replica");
  holder.db = drizzle(pg);
}, 60_000);
afterAll(() => pg.close());

beforeEach(async () => {
  startNextTurnFromInbox.mockReset();
  startNextTurnFromInbox.mockResolvedValue("none");
  // why: PGlite needs real timeouts; only the heartbeat's clock is driven here
  vi.useFakeTimers({
    toFake: ["setInterval", "clearInterval", "Date"],
    now: T0,
  });
  await pg.exec(`
    DELETE FROM "a2a_task";
    DELETE FROM "agent_session_inbox";
    DELETE FROM "agent_session_turn";
    DELETE FROM "agent_session_message";
    DELETE FROM "agent_session";
    DELETE FROM "agent";
    DELETE FROM "workspace";
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u1', 'Support'), ('ws-2', 'org-1', 'u1', 'Other');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('a1', 'ws-1', 'p1', 'Auditor', 'Helps', 'm', 0), ('a2', 'ws-1', 'p1', 'Writer', 'Helps', 'm', 0);
  `);
});

afterEach(async () => {
  // why: a kick from this test must not land in the next one
  await kicksSettled();
  vi.useRealTimers();
});

const db = () => holder.db!;

const seedSession = (values: Partial<typeof agentSession.$inferInsert> = {}) =>
  db()
    .insert(agentSession)
    .values({
      id: "s1",
      workspaceId: "ws-1",
      agentId: "a1",
      status: "succeeded",
      activeLeafId: "a0",
      runHeartbeatAt: T0,
      ...values,
    });

const session = async (id = "s1") =>
  (await db().select().from(agentSession).where(eq(agentSession.id, id))).at(0);

const messageIds = async () =>
  (
    await db()
      .select({ id: agentSessionMessage.id })
      .from(agentSessionMessage)
      .orderBy(asc(agentSessionMessage.id))
  ).map(({ id }) => id);

const writeMessage =
  (id: string, role: "user" | "assistant") =>
  async (tx: Parameters<ClaimInput["onClaimed"]>[0]) => {
    await tx.insert(agentSessionMessage).values({
      agentSessionId: "s1",
      id,
      parentId: null,
      role,
      parts: [{ type: "text", text: id }],
    });
  };

const claim = (overrides: Partial<ClaimInput> = {}) =>
  claimSessionRun({
    orgId: "org-1",
    workspaceId: "ws-1",
    ownerId: "u1",
    agentSessionId: "s1",
    agentId: "a1",
    claimToken: "claim-1",
    turnId: "m1",
    leafId: "m1",
    restoresLeaf: false,
    onClaimed: writeMessage("m1", "user"),
    onLost: vi.fn(),
    ...overrides,
  });

const claimNext = (overrides: Partial<ClaimInput> = {}) =>
  claim({
    claimToken: "claim-2",
    turnId: "m2",
    leafId: "m2",
    onClaimed: writeMessage("m2", "user"),
    ...overrides,
  });

const reply = () =>
  Promise.resolve({ id: "r1", write: writeMessage("r1", "assistant") });

const replyMessage: PlatypusUIMessage = {
  id: "r1",
  role: "assistant",
  parts: [{ type: "text", text: "All clear" }],
};

const succeeded = { status: "succeeded" as const, messages: [replyMessage] };

const eventually = async (check: () => Promise<void> | void) => {
  for (let tries = 0; ; tries += 1) {
    try {
      await check();
      return;
    } catch (error) {
      if (tries >= 100) throw error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
};

// why: long enough for a deferred kick to have run, so its absence means something
const kicksSettled = () => new Promise((resolve) => setTimeout(resolve, 30));

const beatTo = async (seconds: number) => {
  await vi.advanceTimersByTimeAsync(at(seconds).getTime() - Date.now());
};

describe("claiming a Session", () => {
  it("takes an idle Session and moves its leaf to the message it answers", async () => {
    await seedSession({ memorySnapshot: "old" });

    const run = await claim({ memorySnapshot: "snapshot-json" });

    expect(await session()).toMatchObject({
      status: "running",
      activeLeafId: "m1",
      memorySnapshot: "snapshot-json",
      runClaim: "claim-1",
      runHeartbeatAt: T0,
      lastTurnAt: T0,
    });
    expect(await messageIds()).toEqual(["m1"]);
    await run.end({ status: "cancelled", messages: [] });
  });

  it("creates a Session that does not exist yet", async () => {
    const run = await claim();

    expect(await session()).toMatchObject({
      workspaceId: "ws-1",
      agentId: "a1",
      status: "running",
      memorySnapshot: null,
    });
    await run.end({ status: "cancelled", messages: [] });
  });

  it("tells the caller which leaf it replaced", async () => {
    await seedSession();
    const seen: unknown[] = [];

    const run = await claim({
      onClaimed: (_tx, claimed) => {
        seen.push(claimed);
        return Promise.resolve();
      },
    });

    expect(seen).toEqual([{ activeLeafId: "a0" }]);
    await run.end({ status: "cancelled", messages: [] });
  });

  it.each<[string, Partial<typeof agentSession.$inferInsert>, () => object]>([
    ["another Agent's Session", {}, () => ({ agentId: "a2" })],
    [
      "a Session id another Workspace holds",
      { workspaceId: "ws-2" },
      () => ({}),
    ],
    ["a Workspace that has a new Owner", {}, () => ({ ownerId: "u-old" })],
    ["an Agent that is not in the Workspace", {}, () => ({ agentId: "gone" })],
    [
      "a Session whose run beat 59 seconds ago",
      { status: "running", runHeartbeatAt: at(-59) },
      () => ({}),
    ],
  ])("refuses %s, and writes nothing", async (_name, row, input) => {
    await seedSession(row);
    const before = await session();

    await expect(claim(input())).rejects.toThrow(ConflictError);

    expect(await session()).toEqual(before);
    expect(await messageIds()).toEqual([]);
  });

  it("refuses a delegated task whose parent Session is gone", async () => {
    await expect(
      claim({
        newAgentSession: { agentId: "a1", parentAgentSessionId: "gone" },
      }),
    ).rejects.toThrow(ConflictError);

    expect(await session()).toBeUndefined();
  });

  it("takes over a Session whose run went silent a minute ago", async () => {
    await seedSession({
      status: "running",
      runClaim: "claim-0",
      runHeartbeatAt: at(-61),
    });

    const run = await claim();

    expect(await session()).toMatchObject({
      status: "running",
      runClaim: "claim-1",
      runHeartbeatAt: T0,
    });
    await run.end({ status: "cancelled", messages: [] });
  });

  it("leaves the Session as it was when the caller's writes fail", async () => {
    await seedSession();
    const before = await session();

    await expect(
      claim({ onClaimed: () => Promise.reject(new Error("no")) }),
    ).rejects.toThrow("no");

    expect(await session()).toEqual(before);
  });
});

describe("holding a Session", () => {
  it("beats every 15 seconds until the run ends", async () => {
    await seedSession();
    const run = await claim();

    for (const seconds of [15, 30]) {
      await beatTo(seconds);
      await eventually(async () =>
        expect((await session())?.runHeartbeatAt).toEqual(at(seconds)),
      );
    }
    await run.end({ status: "succeeded", messages: [] });
    await beatTo(90);
    await kicksSettled();

    expect((await session())?.runHeartbeatAt).toEqual(at(30));
  });

  it("saves a reply in progress without ending the run", async () => {
    await seedSession();
    const run = await claim();

    await run.saveProgress(reply);

    expect(await session()).toMatchObject({
      status: "running",
      activeLeafId: "r1",
    });
    expect(await messageIds()).toEqual(["m1", "r1"]);
    await run.end({ status: "cancelled", messages: [] });
  });
});

describe("ending a run", () => {
  it("saves the reply and the end together", async () => {
    await seedSession();
    const run = await claim();

    expect(await run.end(succeeded, reply)).toBe("written");

    expect(await session()).toMatchObject({
      status: "succeeded",
      activeLeafId: "r1",
    });
    expect(await messageIds()).toEqual(["m1", "r1"]);
  });

  it.each([
    ["cannot be prepared", () => Promise.reject(new Error("storage down"))],
    [
      "cannot be written",
      () =>
        Promise.resolve({
          id: "r1",
          write: () => Promise.reject(new Error("db down")),
        }),
    ],
  ])("ends the Session failed when its reply %s", async (_name, broken) => {
    await seedSession();
    const run = await claim();

    expect(await run.end(succeeded, broken)).toBe("ended");

    expect(await session()).toMatchObject({
      status: "failed",
      activeLeafId: "m1",
    });
    expect(await messageIds()).toEqual(["m1"]);
  });

  it("puts back the leaf of a regenerate that wrote no reply", async () => {
    await seedSession();
    const run = await claim({
      leafId: "u0",
      restoresLeaf: true,
      onClaimed: () => Promise.resolve(),
    });
    expect((await session())?.activeLeafId).toBe("u0");

    await run.end({ status: "cancelled", messages: [] });

    expect(await session()).toMatchObject({
      status: "cancelled",
      activeLeafId: "a0",
    });
  });

  it("keeps the leaf of a regenerate that saved part of a reply", async () => {
    await seedSession();
    const run = await claim({
      leafId: "u0",
      restoresLeaf: true,
      onClaimed: () => Promise.resolve(),
    });
    await run.saveProgress(reply);

    await run.end({ status: "cancelled", messages: [] });

    expect((await session())?.activeLeafId).toBe("r1");
  });
});

describe("what follows a run's end", () => {
  it("starts the next waiting message only once the run has unregistered", async () => {
    await seedSession();
    const registeredAtStart: boolean[] = [];
    startNextTurnFromInbox.mockImplementation(() => {
      registeredAtStart.push(runRegistry.has("s1"));
      return Promise.resolve("none");
    });
    const run = await claim();
    const lifecycle = startRun({
      runId: "s1",
      onTerminate: async ({ status }) => {
        await run.end({ status, messages: [] });
      },
    });

    await lifecycle.finish("succeeded");
    await eventually(() =>
      expect(startNextTurnFromInbox).toHaveBeenCalledExactlyOnceWith({
        agentSessionId: "s1",
        workspaceId: "ws-1",
      }),
    );

    expect(registeredAtStart).toEqual([false]);
  });

  const seedA2a = async () => {
    await seedSession({ a2aEndpointId: "ep-1" });
  };
  const withTask =
    (messageId: string): ClaimInput["onClaimed"] =>
    async (tx) => {
      await writeMessage(messageId, "user")(tx);
      await tx.insert(a2aTask).values({
        id: `task-${messageId}`,
        agentSessionId: "s1",
        messageId,
        endpointId: "ep-1",
        tokenId: "tok-1",
        statusAt: T0,
      });
    };
  const taskState = async (id: string) =>
    (await db().select().from(a2aTask).where(eq(a2aTask.id, id))).at(0)?.state;

  it("records an A2A Task's end with the Session's, and starts no waiting message", async () => {
    await seedA2a();
    const run = await claim({ onClaimed: withTask("m1") });

    // why: read inside the ending transaction, so a later write cannot supply the state
    let stateAtSave: unknown = "unread";
    const base = holder.db!;
    const transaction = base.transaction.bind(base);
    const spy = vi
      .spyOn(base, "transaction")
      .mockImplementationOnce((work, config) =>
        transaction(async (tx) => {
          const result = await work(tx);
          [{ state: stateAtSave }] = await tx.select().from(a2aTask);
          return result;
        }, config),
      );
    await run.end({ status: "cancelled", messages: [] });
    spy.mockRestore();

    expect(stateAtSave).toBe("canceled");
    await kicksSettled();
    expect(startNextTurnFromInbox).not.toHaveBeenCalled();
  });

  it("never ends the next turn's A2A Task", async () => {
    await seedA2a();
    const run = await claim({ onClaimed: withTask("m1") });
    await run.end({ status: "cancelled", messages: [] });
    const next = await claimNext({ onClaimed: withTask("m2") });
    await kicksSettled();

    expect(await taskState("task-m1")).toBe("canceled");
    expect(await taskState("task-m2")).toBeNull();
    await next.end({ status: "succeeded", messages: [] });
  });

  it("still ends the Session when the A2A Task's end cannot be recorded", async () => {
    await seedA2a();
    const run = await claim({ onClaimed: withTask("m1") });
    await pg.exec(`
      CREATE FUNCTION refuse_task_end() RETURNS trigger AS $$
        BEGIN RAISE EXCEPTION 'task end refused'; END $$ LANGUAGE plpgsql;
      CREATE TRIGGER refuse_task_end BEFORE UPDATE ON "a2a_task"
        FOR EACH ROW EXECUTE FUNCTION refuse_task_end();
      ALTER TABLE "a2a_task" ENABLE ALWAYS TRIGGER refuse_task_end;
    `);
    try {
      expect(await run.end(succeeded, reply)).toBe("ended");
      await kicksSettled();
    } finally {
      await pg.exec(`
        DROP TRIGGER refuse_task_end ON "a2a_task";
        DROP FUNCTION refuse_task_end;
      `);
    }

    expect((await session())?.status).toBe("failed");
  });

  const claimTask = () =>
    claim({
      newAgentSession: { agentId: "a1", parentAgentSessionId: "parent" },
    });
  const inbox = () => db().select().from(agentSessionInbox);

  it("saves a delegated task's result to the User's own Session and starts it", async () => {
    await seedSession({ id: "parent", activeLeafId: null });
    const run = await claimTask();

    await run.end(succeeded, reply);

    expect(await inbox()).toEqual([
      expect.objectContaining({
        agentSessionId: "parent",
        kind: "task_result",
        taskAgentSessionId: "s1",
        taskOutcome: "succeeded",
        parts: [{ type: "text", text: "All clear" }],
      }),
    ]);
    await eventually(() =>
      expect(startNextTurnFromInbox.mock.calls).toEqual(
        expect.arrayContaining([
          [{ agentSessionId: "parent", workspaceId: "ws-1" }],
          [{ agentSessionId: "s1", workspaceId: "ws-1" }],
        ]),
      ),
    );
    expect(startNextTurnFromInbox).toHaveBeenCalledTimes(2);
  });

  it("names the Agent in a failed task's result", async () => {
    await seedSession({ id: "parent", activeLeafId: null });
    const run = await claimTask();

    await run.end({
      status: "failed",
      messages: [],
      error: new Error("model down"),
    });

    const [entry] = await inbox();
    expect(entry.taskOutcome).toBe("failed");
    expect(JSON.stringify(entry.parts)).toContain("Auditor");
    expect(JSON.stringify(entry.parts)).toContain("model down");
  });

  it("records a task stopped by a shutdown as failed", async () => {
    await seedSession({ id: "parent", activeLeafId: null });
    const run = await claimTask();

    await run.end({
      status: "cancelled",
      messages: [],
      stoppedByShutdown: true,
    });

    expect((await session())?.status).toBe("failed");
    expect((await inbox())[0].taskOutcome).toBe("failed");
  });

  it.each([
    ["a Trigger run's Session", { triggerRunId: "run-1" }],
    ["an A2A Session", { a2aEndpointId: "ep-1" }],
  ])("saves no task result when the parent is %s", async (_name, parent) => {
    await seedSession({ id: "parent", activeLeafId: null, ...parent });
    const run = await claimTask();

    await run.end(succeeded, reply);
    await kicksSettled();

    expect((await session())?.status).toBe("succeeded");
    expect(await inbox()).toEqual([]);
    expect(startNextTurnFromInbox).not.toHaveBeenCalled();
  });

  it("keeps a task cancelled at shutdown when its parent takes no result", async () => {
    await seedSession({
      id: "parent",
      activeLeafId: null,
      triggerRunId: "run-1",
    });
    const run = await claimTask();

    await run.end({
      status: "cancelled",
      messages: [],
      stoppedByShutdown: true,
    });

    expect((await session())?.status).toBe("cancelled");
  });

  it("saves no task result for a new Owner", async () => {
    await seedSession({ id: "parent", activeLeafId: null });
    const run = await claimTask();
    await pg.exec(`UPDATE "workspace" SET "owner_id" = 'u2'`);

    await run.end(succeeded, reply);

    expect((await session())?.status).toBe("succeeded");
    expect(await inbox()).toEqual([]);
  });
});

describe("a run that lost its Session", () => {
  const goSilent = async () => {
    await pg.exec(
      `UPDATE "agent_session" SET "run_heartbeat_at" = '2026-08-30 11:58:00'`,
    );
  };

  it("writes nothing and starts nothing once another run holds the Session", async () => {
    await seedSession();
    const onLost = vi.fn();
    const run = await claim({ onLost });
    await goSilent();
    const next = await claimNext();

    expect(await run.end(succeeded, reply)).toBe("lost");
    expect(await run.end(succeeded, reply)).toBe("lost");
    await kicksSettled();

    expect(await session()).toMatchObject({
      status: "running",
      activeLeafId: "m2",
      runClaim: "claim-2",
    });
    expect(await messageIds()).toEqual(["m1", "m2"]);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(startNextTurnFromInbox).not.toHaveBeenCalled();
    await next.end({ status: "cancelled", messages: [] });
  });

  it("leaves the new run's heartbeat alone, and learns of its loss from it", async () => {
    await seedSession();
    const onLost = vi.fn();
    await claim({ onLost });
    // why: the new claim is written by hand, so no beat of its own lands beside the old run's
    await pg.exec(
      `UPDATE "agent_session" SET "run_claim" = 'claim-2', "run_heartbeat_at" = '2026-08-30 12:00:01'`,
    );

    await beatTo(15);
    await eventually(() => expect(onLost).toHaveBeenCalledTimes(1));

    expect((await session())?.runHeartbeatAt).toEqual(at(1));
  });

  it("keeps a Session that recovery failed, and a new turn can take it", async () => {
    await seedSession();
    const run = await claim();
    await goSilent();
    await recoverStuckAgentSessions();

    await run.saveProgress(reply);
    expect(await run.end(succeeded, reply)).toBe("lost");
    expect((await session())?.status).toBe("failed");

    const next = await claimNext();
    await next.end({ status: "succeeded", messages: [] });
    expect(await session()).toMatchObject({
      status: "succeeded",
      activeLeafId: "m2",
    });
  });

  it.each([
    ["stops its own model call", "m1", true],
    ["never stops a newer turn under the same run id", "m2", false],
  ])("%s", async (_name, registeredTurn, aborted) => {
    await seedSession();
    const handle = runRegistry.register("s1", { turnId: registeredTurn });
    try {
      const run = await claim();
      await goSilent();
      await recoverStuckAgentSessions();

      await run.saveProgress(reply);

      expect(handle.signal.aborted).toBe(aborted);
    } finally {
      runRegistry.unregister("s1");
    }
  });
});

describe("deleting a message around a Session run", () => {
  const seedReply = () =>
    db()
      .insert(agentSessionMessage)
      .values({ agentSessionId: "s1", id: "a0", role: "assistant", parts: [] });
  const deletedIds = async () =>
    (await db().select().from(agentSessionMessage))
      .filter((message) => message.deletedAt)
      .map(({ id }) => id);

  it("is refused once a turn has taken the Session, and allowed when it ends", async () => {
    await seedSession();
    await seedReply();
    const run = await claim();

    await expect(deleteMessage("s1", "a0")).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(await deletedIds()).toEqual([]);

    await run.end({ status: "cancelled", messages: [] });
    await deleteMessage("s1", "a0");
    expect(await deletedIds()).toEqual(["a0"]);
  });

  it("is allowed when the run has gone silent", async () => {
    await seedSession({ status: "running", runHeartbeatAt: at(-61) });
    await seedReply();

    await deleteMessage("s1", "a0");

    expect(await deletedIds()).toEqual(["a0"]);
  });
});

describe("the Turn record", () => {
  const turns = () =>
    db()
      .select()
      .from(agentSessionTurn)
      .orderBy(asc(agentSessionTurn.startedAt), asc(agentSessionTurn.id));
  const goSilent = () =>
    pg.exec(
      `UPDATE "agent_session" SET "run_heartbeat_at" = '2026-08-30 11:58:00'`,
    );
  const refuseTurnWrites = async (
    when: "INSERT" | "UPDATE",
    condition = "true",
  ) => {
    await pg.exec(`
      CREATE FUNCTION refuse_turn() RETURNS trigger AS $$
        BEGIN RAISE EXCEPTION 'turn refused'; END $$ LANGUAGE plpgsql;
      CREATE TRIGGER refuse_turn BEFORE ${when} ON "agent_session_turn"
        FOR EACH ROW WHEN (${condition}) EXECUTE FUNCTION refuse_turn();
      ALTER TABLE "agent_session_turn" ENABLE ALWAYS TRIGGER refuse_turn;
    `);
  };
  const allowTurnWrites = () =>
    pg.exec(`DROP FUNCTION IF EXISTS refuse_turn() CASCADE`);
  afterEach(allowTurnWrites);

  it("takes no Session when the record cannot be created", async () => {
    await seedSession();
    const before = await session();
    await refuseTurnWrites("INSERT");

    await expect(claim()).rejects.toThrow();

    expect(await session()).toEqual(before);
    expect(await messageIds()).toEqual([]);
  });

  it("saves no reply as succeeded when the record's end cannot be saved", async () => {
    await seedSession();
    const run = await claim();
    await refuseTurnWrites("UPDATE", `NEW."status" = 'succeeded'`);

    expect(await run.end(succeeded, reply)).toBe("ended");

    expect(await session()).toMatchObject({
      status: "failed",
      activeLeafId: "m1",
    });
    expect(await messageIds()).toEqual(["m1"]);
    expect(await turns()).toMatchObject([
      {
        status: "failed",
        replyId: null,
        error: "The Turn's reply could not be saved",
        endedAt: T0,
      },
    ]);
  });

  it("leaves a Turn whose end can't be saved at all for recovery to end", async () => {
    await seedSession();
    const run = await claim();
    await refuseTurnWrites("UPDATE");
    await run.end(succeeded, reply);
    expect((await session())?.status).toBe("running");
    expect(await turns()).toMatchObject([{ status: "running" }]);

    await allowTurnWrites();
    await goSilent();
    await recoverStuckAgentSessions();

    expect((await session())?.status).toBe("failed");
    expect(await turns()).toMatchObject([{ status: "failed" }]);
  });

  it("ends a silent run's record when the next Turn takes its Session", async () => {
    await seedSession();
    const run = await claim();
    await run.saveProgress(reply);
    await goSilent();

    const next = await claimNext();

    const [dead] = await turns();
    expect(await turns()).toMatchObject([
      {
        id: "claim-1",
        status: "failed",
        replyId: "r1",
        error: "Platypus restarted before this Turn finished",
        endedAt: T0,
      },
      { id: "claim-2", status: "running", endedAt: null },
    ]);
    expect(await run.end(succeeded, reply)).toBe("lost");
    await next.end({ status: "succeeded", messages: [] });
    expect(await turns()).toMatchObject([
      dead,
      { id: "claim-2", status: "succeeded" },
    ]);
  });

  it("ends a delegated task's record as cancelled when the Workspace is transferred", async () => {
    await seedSession({ id: "parent" });
    const run = await claim({
      newAgentSession: { agentId: "a1", parentAgentSessionId: "parent" },
    });

    await db().transaction((tx) =>
      endTransferredTaskRuns(
        tx as unknown as Parameters<typeof endTransferredTaskRuns>[0],
        "ws-1",
        at(5),
      ),
    );

    const ended = await turns();
    expect(ended).toMatchObject([
      { agentSessionId: "s1", status: "cancelled", endedAt: at(5) },
    ]);
    expect(await run.end(succeeded, reply)).toBe("lost");
    expect(await turns()).toEqual(ended);
  });

  it("stores an error that holds a NUL character", async () => {
    await seedSession();
    const run = await claim();

    await run.end({
      status: "failed",
      messages: [],
      error: new Error("bad\u0000byte"),
    });

    expect(await turns()).toMatchObject([
      { status: "failed", error: "badbyte" },
    ]);
  });

  it.each<[string, Partial<typeof agentSession.$inferInsert>]>([
    ["an A2A Session", { a2aEndpointId: "ep-1" }],
    ["a Trigger run's Session", { triggerRunId: "run-1" }],
  ])("is not kept for %s", async (_name, binding) => {
    await seedSession(binding);

    const run = await claim();
    await run.end(succeeded, reply);

    expect((await session())?.status).toBe("succeeded");
    expect(await turns()).toEqual([]);
  });
});
