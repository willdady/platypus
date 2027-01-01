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
import pg from "pg";
import type {
  LanguageModelV3CallOptions,
  LanguageModelV3StreamPart,
} from "@ai-sdk/provider";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { z } from "zod";
import {
  createScratchPostgres,
  type ScratchPostgres,
} from "../db/postgres.test-fixtures.ts";
import type { DelegatedTurn, JoinedRequest } from "../runs/types.ts";

// why: test-setup installs the fake db; this test needs the real pool
vi.unmock("../index.ts");
vi.unmock("../auth.ts");

const { child } = vi.hoisted(() => ({
  child: {
    answers: (
      _options: unknown,
    ): Promise<{ stream: ReadableStream<LanguageModelV3StreamPart> }> =>
      Promise.reject(new Error("no answer set")),
    work: (): Promise<string> => Promise.resolve("ok"),
    close: (): Promise<void> => Promise.resolve(),
  },
}));

vi.mock("./provider.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./provider.ts")>()),
  openProvider: () => ({
    languageModel: () =>
      new MockLanguageModelV3({
        doStream: (options) => child.answers(options),
      }),
    searchTools: () => ({}),
  }),
}));

const ORG = "org-1";
const WORKSPACE = "ws-1";
const OWNER = "owner-1";
const PARENT = "parent";
const ASKING = "asking-turn";

let scratch: ScratchPostgres;
let holder: pg.Client;
let watcher: pg.Client;
let ready = false;

const load = async () => ({
  ...(await import("./turn-start.ts")),
  ...(await import("./delegated-inbox.ts")),
  ...(await import("./agent-session-inbox.ts")),
  ...(await import("./agent-session-run-lifecycle.ts")),
  ...(await import("./workspace-transfer.ts")),
  ...(await import("./agent-session-messages.ts")),
  ...(await import("../runs/run-registry.ts")),
  ...(await import("../index.ts")),
});
let backend: Awaited<ReturnType<typeof load>>;

beforeAll(async () => {
  scratch = await createScratchPostgres("delegated_inbox_race");
  process.env.DATABASE_URL = scratch.url;
  backend = await load();
  const { registerToolSet } = await import("../tools/index.ts");
  registerToolSet("test.delegated-race", {
    name: "Delegated race test",
    category: "Test",
    description: "A Tool and a close that a test can hold",
    buildTurnTools: (context) => {
      context.registerCloser(() => child.close(), {
        toolSetId: "test.delegated-race",
      });
      return Promise.resolve({
        work: {
          inputSchema: z.object({}),
          execute: () => child.work(),
        },
      });
    },
  });
  holder = new pg.Client({ connectionString: scratch.url });
  watcher = new pg.Client({ connectionString: scratch.url });
  await holder.connect();
  await watcher.connect();
  await holder.query(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('${OWNER}', 'Olive', 'olive@example.com', true, now(), now()),
             ('owner-2', 'Noah', 'noah@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('${ORG}', 'Acme');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role")
      VALUES ('m-1', '${ORG}', '${OWNER}', 'member'), ('m-2', '${ORG}', 'owner-2', 'member');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('${WORKSPACE}', '${ORG}', '${OWNER}', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "memory_extraction_model_id", "modelIds")
      VALUES ('p1', '${ORG}', 'P', 'OpenAI', 'k', 'm', '[{"id":"m","passthroughFileTypes":[]}]');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-1', '${WORKSPACE}', 'provider', 'p1');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "sub_agent_ids", "tool_set_ids", "avatar_color")
      VALUES ('child-agent', '${WORKSPACE}', 'p1', 'Child', 'Works', 'm', '[]', '["test.delegated-race"]', 0),
             ('parent-agent', '${WORKSPACE}', 'p1', 'Parent', 'Asks', 'm', '["child-agent"]', '[]', 0);
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('trigger-1', '${WORKSPACE}', 'parent-agent', 'cron', 'Nightly', 'Go',
              '{"cronExpression":"0 * * * *","timezone":"UTC","isOneOff":false}');
  `);
  ready = true;
});

afterAll(async () => {
  if (!ready) return;
  await backend.pool.end();
  await holder.end();
  await watcher.end();
  await scratch.drop();
});

// why: the parent is mid-reply under a claim this process does not hold, so its results wait and start nothing here
const seedParent = async (waits = false) => {
  await holder.query(`
    UPDATE "workspace" SET "owner_id" = '${OWNER}';
    UPDATE "agent_session" SET "active_leaf_id" = NULL;
    DELETE FROM "agent_session" WHERE "parent_agent_session_id" IS NOT NULL;
    DELETE FROM "agent_session";
    DELETE FROM "trigger_run";
    ${waits ? `INSERT INTO "trigger_run" ("id", "trigger_id", "status") VALUES ('run-1', 'trigger-1', 'running');` : ""}
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "status", "run_claim", "run_heartbeat_at", "trigger_run_id")
      VALUES ('${PARENT}', '${WORKSPACE}', 'parent-agent', 'running', '${ASKING}', now() + interval '1 day', ${waits ? "'run-1'" : "NULL"});
    INSERT INTO "agent_session_message" ("id", "agent_session_id", "role", "parts")
      VALUES ('reply', '${PARENT}', 'assistant', '[]'), ('aside', '${PARENT}', 'assistant', '[]');
    UPDATE "agent_session" SET "active_leaf_id" = 'reply' WHERE "id" = '${PARENT}';
    ${
      waits
        ? ""
        : `INSERT INTO "agent_session_turn" ("id", "agent_session_id", "requested_by", "causing_agent_ids", "status", "started_at")
             VALUES ('${ASKING}', '${PARENT}', 'user', '["parent-agent"]', 'running', now());`
    }
  `);
};

beforeEach(async () => {
  await seedParent();
  child.answers = () => says("Done.");
  child.work = () => Promise.resolve("ok");
  child.close = () => Promise.resolve();
});

afterEach(async () => {
  await holder.query("ROLLBACK");
  const { runRegistry } = backend;
  for (const { runId } of runRegistry.heldRuns()) runRegistry.cancel(runId);
  expect(await runRegistry.whenIdle(10_000)).toBe(true);
});

const stream = (
  parts: LanguageModelV3StreamPart[],
  unified: "stop" | "tool-calls",
) =>
  Promise.resolve({
    stream: convertArrayToReadableStream<LanguageModelV3StreamPart>([
      { type: "stream-start", warnings: [] },
      ...parts,
      {
        type: "finish",
        finishReason: { unified, raw: unified },
        usage: {
          inputTokens: {
            total: 10,
            noCache: 10,
            cacheRead: undefined,
            cacheWrite: undefined,
          },
          outputTokens: { total: 4, text: 4, reasoning: undefined },
        },
      },
    ]),
  });

const says = (text: string) =>
  stream(
    [
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: text },
      { type: "text-end", id: "t" },
    ],
    "stop",
  );

const calls = () =>
  stream(
    [{ type: "tool-call", toolCallId: "w-1", toolName: "work", input: "{}" }],
    "tool-calls",
  );

const delegation = (waits = false) =>
  backend.delegationFrom({
    parentAgentSessionId: PARENT,
    ...(waits ? {} : { parentTurnId: ASKING }),
    ownerId: OWNER,
    waits,
  });

type Sender = ReturnType<typeof delegation>;

const send = (
  sender: Sender,
  text: string,
  sessionId?: string,
  signal?: AbortSignal,
) =>
  sender.start({
    agentId: "child-agent",
    text,
    toolCallId: `call-${text}`,
    continues: sessionId,
    signal,
  });

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

// why: pg_stat_activity names the lock waiters, so a test that expects two in a queue fails if one ran instead
const waiters = (count: number) =>
  vi.waitFor(
    async () => {
      const { rows } = await watcher.query<{ count: number }>(`
        SELECT count(*)::int AS count FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`);
      expect(rows[0].count).toBeGreaterThanOrEqual(count);
    },
    { timeout: 10_000, interval: 10 },
  );

const settled = (promise: Promise<unknown>) =>
  promise.then(
    () => "done",
    (error: Error) => error.message,
  );

// why: the parent's row is held while both queue for it, so they run in the order given
const inOrder = async (
  first: () => Promise<unknown>,
  second: () => Promise<unknown>,
  held = `SELECT 1 FROM "agent_session" WHERE "id" = '${PARENT}' FOR UPDATE`,
) => {
  await holder.query("BEGIN");
  await holder.query(held);
  const one = settled(first());
  await waiters(1);
  const two = settled(second());
  await waiters(2);
  await holder.query("COMMIT");
  return Promise.all([one, two]);
};

type Request = { text: string; notDone?: true };

const results = async () =>
  (
    await watcher.query<{
      task_outcome: string;
      task_turn_id: string | null;
      task_requests: Request[];
    }>(
      `SELECT * FROM "agent_session_inbox" WHERE "agent_session_id" = '${PARENT}' ORDER BY "position"`,
    )
  ).rows.map((row) => [
    row.task_outcome,
    ...row.task_requests.map(({ text, notDone }) =>
      notDone ? `not ${text}` : text,
    ),
  ]);

const inbox = async (sessionId: string) =>
  (
    await watcher.query<{ state: string; parts: { text: string }[] }>(
      `SELECT * FROM "agent_session_inbox" WHERE "agent_session_id" = $1 ORDER BY "position"`,
      [sessionId],
    )
  ).rows;

const turnCount = async (sessionId: string) =>
  (
    await watcher.query(
      `SELECT 1 FROM "agent_session_turn" WHERE "agent_session_id" = $1`,
      [sessionId],
    )
  ).rowCount;

// why: heldRuns drops a cancelled run before its end is saved; whenIdle waits until it is
const isQuiet = async (sessionId: string) =>
  (await backend.runRegistry.whenIdle(0)) &&
  (await inbox(sessionId)).every(({ state }) => state !== "waiting");

// why: asked twice, because a late start that a Stop overtook still holds its run until its claim refuses it
const quiet = (sessionId: string) =>
  vi.waitFor(
    async () => {
      expect(await isQuiet(sessionId)).toBe(true);
      await pause(50);
      expect(await isQuiet(sessionId)).toBe(true);
    },
    { timeout: 15_000 },
  );

// why: every request is named by exactly one result, whichever way the race went
const eachNamedOnce = async (...texts: string[]) => {
  const named = (await results())
    .flatMap(([, ...requests]) => requests)
    .map((text) => text.replace(/^not /, ""));
  expect(named.sort()).toEqual([...texts].sort());
};

// why: holds the child in its Tool call, or after its last step and before its end is saved
const working = async (hold: "work" | "close", sender = delegation()) => {
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const wait = async () => {
    child[hold] = () => Promise.resolve("ok") as Promise<never>;
    held.resolve();
    await release.promise;
    return "ok";
  };
  child[hold] = wait as () => Promise<never>;
  let called = false;
  child.answers = () => {
    if (hold === "close" || called) return says("Done.");
    called = true;
    return calls();
  };
  const turn = (await send(sender, "first")) as DelegatedTurn;
  await held.promise;
  return { turn, id: turn.agentSessionId, sender, release: release.resolve };
};

const changing = async (query: string) => {
  const client = new pg.Client({ connectionString: scratch.url });
  await client.connect();
  try {
    await client.query(query);
  } finally {
    await client.end();
  }
};

const ref = (agentSessionId: string) => ({
  agentSessionId,
  workspaceId: WORKSPACE,
});

describe("a request sent to a Sub-Agent at the same moment as something else", () => {
  it("opens its own Turn when it is saved just before that one ends", async () => {
    const { id, sender, release } = await working("close");
    await inOrder(
      () => send(sender, "second", id),
      () => {
        release();
        return pause(0);
      },
    );
    await quiet(id);
    expect(await results()).toEqual([
      ["succeeded", "first"],
      ["succeeded", "second"],
    ]);
    expect(await turnCount(id)).toBe(2);
  });

  it("opens its own Turn when that one ends just before it is saved", async () => {
    const { id, sender, release } = await working("close");
    await inOrder(
      () => {
        release();
        return pause(0);
      },
      () => send(sender, "second", id),
    );
    await quiet(id);
    expect(await results()).toEqual([
      ["succeeded", "first"],
      ["succeeded", "second"],
    ]);
  });

  it("is not done when Stop comes just after it", async () => {
    const { id, sender, release } = await working("work");
    await inOrder(
      () => send(sender, "second", id),
      () => backend.stopDelegatedSession(ref(id)),
    );
    release();
    await quiet(id);
    expect(await results()).toEqual([["stopped", "first", "not second"]]);
    expect(await turnCount(id)).toBe(1);
  });

  it("is not done when it comes just after Stop, while the Turn is ending", async () => {
    const { id, sender, release } = await working("work");
    await inOrder(
      () => backend.stopDelegatedSession(ref(id)),
      () => send(sender, "second", id),
    );
    release();
    await quiet(id);
    expect(await results()).toEqual([["stopped", "first", "not second"]]);
    expect(await turnCount(id)).toBe(1);
  });

  it.each(["Stop", "the end"])(
    "has one outcome when it waits, and %s is first of Stop and the Turn's own end",
    async (first) => {
      const { id, sender, release } = await working("close");
      await send(sender, "second", id);
      const stop = () => backend.stopDelegatedSession(ref(id));
      const end = () => {
        release();
        return pause(0);
      };
      await (first === "Stop" ? inOrder(stop, end) : inOrder(end, stop));
      await quiet(id);
      expect(await results()).toEqual(
        first === "Stop"
          ? [["succeeded", "first", "not second"]]
          : [
              ["succeeded", "first"],
              ["stopped", "not second"],
            ],
      );
      expect(await turnCount(id)).toBe(1);
    },
  );

  it.each(["Stop", "the start"])(
    "has one outcome when %s is first of Stop and its own late start",
    async (first) => {
      const { id, sender, release } = await working("close");
      await send(sender, "second", id);
      child.answers = (options: unknown) =>
        new Promise((_resolve, reject) => {
          const { abortSignal } = options as LanguageModelV3CallOptions;
          abortSignal?.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        });
      const stop = () => backend.stopDelegatedSession(ref(id));
      if (first === "the start") {
        release();
        await vi.waitFor(async () => expect(await turnCount(id)).toBe(2), {
          timeout: 10_000,
        });
        await stop();
      } else {
        await holder.query("BEGIN");
        await holder.query(
          `SELECT 1 FROM "agent_session" WHERE "id" = '${PARENT}' FOR UPDATE`,
        );
        release();
        await waiters(1);
        // why: queued ahead of the late start, which only begins once the end is saved
        const stopping = stop();
        await waiters(2);
        await holder.query("COMMIT");
        await stopping;
      }
      await quiet(id);
      expect(await results()).toEqual([
        ["succeeded", "first"],
        ["stopped", first === "Stop" ? "not second" : "second"],
      ]);
    },
  );

  it("counts as read when the Sub-Agent read it just before Stop, and its reply is saved just after", async () => {
    const { id, sender, release } = await working("work");
    await send(sender, "second", id);
    child.answers = (options: unknown) =>
      Promise.resolve({
        stream: new ReadableStream<LanguageModelV3StreamPart>({
          start: (controller) => {
            for (const part of [
              { type: "stream-start" as const, warnings: [] },
              { type: "text-start" as const, id: "t" },
              { type: "text-delta" as const, id: "t", delta: "On it" },
            ]) {
              controller.enqueue(part);
            }
            const { abortSignal } = options as LanguageModelV3CallOptions;
            abortSignal?.addEventListener("abort", () =>
              controller.error(new Error("aborted")),
            );
          },
        }),
      });
    await holder.query("BEGIN");
    await holder.query(
      `SELECT 1 FROM "agent_session" WHERE "id" = '${id}' FOR UPDATE`,
    );
    const stopping = backend.stopDelegatedSession(ref(id));
    await waiters(1);
    release();
    await vi.waitFor(async () =>
      expect(
        (
          await watcher.query(
            `SELECT 1 FROM "agent_session_inbox" WHERE "agent_session_id" = $1 AND "state" = 'waiting' AND "taken_by" IS NOT NULL`,
            [id],
          )
        ).rowCount,
      ).toBe(1),
    );
    await holder.query("COMMIT");
    await stopping;
    await quiet(id);
    expect(await results()).toEqual([["stopped", "first", "second"]]);
    expect((await inbox(id)).map(({ state }) => state)).toEqual(["delivered"]);
  });

  it.each(["the edit", "the request"])(
    "is refused or kept, never lost, when %s is first of it and an edit of the parent's path",
    async (first) => {
      const { id, sender, release } = await working("work");
      // why: the first request is on the parent's path, and the edit takes it off
      await holder.query(
        `UPDATE "agent_session_message" SET "metadata" = jsonb_build_object('delegatedSessions', jsonb_build_object('call-first', $1::text)) WHERE "id" = 'reply'`,
        [id],
      );
      const later = delegation();
      const edit = () =>
        changing(
          `UPDATE "agent_session" SET "active_leaf_id" = 'aside' WHERE "id" = '${PARENT}'`,
        );
      const request = () => send(later, "second", id);
      const [one, two] = await (first === "the edit"
        ? inOrder(edit, request)
        : inOrder(request, edit));
      release();
      await quiet(id);
      if (first === "the edit") {
        expect([one, two]).toEqual([
          "done",
          expect.stringContaining("not part of this conversation"),
        ]);
        expect(await inbox(id)).toEqual([]);
        expect(await results()).toEqual([["succeeded", "first"]]);
      } else {
        expect([one, two]).toEqual(["done", "done"]);
        expect(await results()).toEqual([["succeeded", "first", "second"]]);
      }
      expect(sender.waits).toBe(false);
    },
  );

  it.each(["the transfer", "the request"])(
    "does nothing for the new Owner when %s is first of it and a transfer",
    async (first) => {
      const { id, sender, release } = await working("work");
      const transfer = () =>
        backend.transferWorkspace({
          orgId: ORG,
          workspaceId: WORKSPACE,
          newOwnerId: "owner-2",
          keepHistory: true,
        } as Parameters<typeof backend.transferWorkspace>[0]);
      const request = () => send(sender, "second", id);
      const held = `SELECT 1 FROM "workspace" WHERE "id" = '${WORKSPACE}' FOR UPDATE`;
      const [one, two] = await (first === "the transfer"
        ? inOrder(transfer, request, held)
        : inOrder(request, transfer, held));
      release();
      await vi.waitFor(
        () => expect(backend.runRegistry.heldRuns()).toEqual([]),
        { timeout: 15_000 },
      );
      await backend.startWaitingInboxTurns();
      expect(first === "the transfer" ? one : two).toBe("done");
      expect((await inbox(id)).map(({ state }) => state)).toEqual(
        first === "the transfer" ? [] : ["removed"],
      );
      expect(await turnCount(id)).toBe(1);
      expect(await results()).toEqual([]);
    },
  );

  it.each(["the recovery", "the request"])(
    "opens its own Turn when %s is first of it and the recovery of a dead Turn",
    async (first) => {
      await holder.query(`
        INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "parent_agent_session_id", "status", "run_claim", "run_heartbeat_at")
          VALUES ('dead', '${WORKSPACE}', 'child-agent', '${PARENT}', 'running', 'dead-turn', now() - interval '1 hour');
        INSERT INTO "agent_session_message" ("id", "agent_session_id", "role", "parts")
          VALUES ('dead-request', 'dead', 'user', '[{"type":"text","text":"first"}]');
        UPDATE "agent_session" SET "active_leaf_id" = 'dead-request' WHERE "id" = 'dead';
        INSERT INTO "agent_session_turn" ("id", "agent_session_id", "message_id", "requested_by", "parent_agent_session_id", "parent_turn_id", "parent_tool_call_id", "causing_agent_ids", "status", "started_at")
          VALUES ('dead-turn', 'dead', 'dead-request', 'agent', '${PARENT}', '${ASKING}', 'call-first', '[]', 'running', now());
        UPDATE "agent_session_message" SET "metadata" = '{"delegatedSessions":{"call-first":"dead"}}' WHERE "id" = 'reply';
      `);
      const recover = () => backend.recoverStuckAgentSessions();
      const request = () => send(delegation(), "second", "dead");
      await (first === "the recovery"
        ? inOrder(recover, request)
        : inOrder(request, recover));
      await quiet("dead");
      expect(await results()).toEqual([
        ["failed", "first"],
        ["succeeded", "second"],
      ]);
    },
  );

  it("has one outcome each time, however the end, Stop and two requests fall", async () => {
    const seen = new Set<string>();
    for (let round = 0; round < 30; round += 1) {
      await seedParent();
      const { id, sender, release } = await working(
        round % 2 ? "work" : "close",
      );
      const soon = () => pause(Math.random() * 12);
      const outcomes = await Promise.all([
        soon().then(release),
        settled(soon().then(() => send(sender, "second", id))),
        settled(soon().then(() => send(sender, "third", id))),
        ...(round % 3
          ? [soon().then(() => backend.stopDelegatedSession(ref(id)))]
          : []),
      ]);
      // why: Stop also cancels a Turn that is still starting, and then the call itself fails and saves nothing
      const sent = ["second", "third"].filter((_text, index) => {
        const outcome = outcomes[index + 1];
        if (outcome === "done") return true;
        expect(outcome).toBe("The task was stopped before it started");
        return false;
      });
      await quiet(id);
      await eachNamedOnce("first", ...sent);
      seen.add(JSON.stringify(await results()));
    }
    // why: the rounds must really differ, or this proves no more than one of the tests above
    expect(seen.size).toBeGreaterThan(2);
  });

  it("always ends both calls of a parent that waits, however they fall", async () => {
    for (let round = 0; round < 20; round += 1) {
      await seedParent(true);
      const sender = delegation(true);
      child.answers = () => says("Done.");
      const first = (await send(sender, "first")) as DelegatedTurn;
      await first.ended;
      const id = first.agentSessionId;
      let steps = 0;
      child.answers = () => {
        steps += 1;
        return round % 2 && steps === 1 ? calls() : says("Done.");
      };
      child.close = () => pause(Math.random() * 10);
      child.work = () => pause(Math.random() * 10).then(() => "ok");
      const end = async (call: DelegatedTurn | JoinedRequest) => {
        const turn = "settled" in call ? await call.settled() : call;
        if (!("ended" in turn)) return Object.keys(turn)[0];
        return (await turn.ended).status;
      };
      const ends = await Promise.all(
        ["second", "third"].map((text) =>
          pause(Math.random() * 10)
            .then(() => send(sender, text, id))
            .then(end),
        ),
      );
      expect(ends).toContain("succeeded");
      expect(
        ends.every((how) => how === "succeeded" || how === "covered"),
      ).toBe(true);
      expect((await inbox(id)).map(({ state }) => state)).not.toContain(
        "waiting",
      );
      expect(await turnCount(id)).toBe(
        1 + ends.filter((how) => how === "succeeded").length,
      );
      expect(await results()).toEqual([]);
    }
  });

  it("leaves nothing waiting when a parent that waits is cancelled as its request is read or saved", async () => {
    for (let round = 0; round < 15; round += 1) {
      await seedParent(true);
      const { id, sender, turn, release } = await working(
        round % 2 ? "work" : "close",
        delegation(true),
      );
      const cancel = new AbortController();
      const second = send(sender, "second", id, cancel.signal).then((call) =>
        "settled" in call ? call.settled() : call,
      );
      const outcome = settled(second);
      await Promise.all([
        pause(Math.random() * 12).then(() => {
          cancel.abort(new Error("cancelled"));
          turn.cancel();
        }),
        pause(Math.random() * 12).then(release),
      ]);
      await outcome;
      await quiet(id);
    }
  });
});
