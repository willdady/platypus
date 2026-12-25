import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import type { ConcreteModelId } from "@platypus/schemas";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { seedA2aWorkspace } from "./a2a.test-fixtures.ts";
import {
  a2aTask as a2aTaskTable,
  outbox as outboxTable,
  trigger as triggerTable,
  triggerRun as triggerRunTable,
  webhook as webhookTable,
} from "../db/schema.ts";
import type { InboundTriggerConfig } from "@platypus/schemas";
import type { Tx } from "../index.ts";
import type { ResolvedRunPlan } from "../runs/types.ts";
import { AgentSessionSink } from "../runs/sinks/agent-session-sink.ts";
import { acceptInboundCall, type InboundTarget } from "./inbound-trigger.ts";
import { sendTokenNotice } from "./bearer-token.ts";
import { endTurnIn } from "./a2a-task-lifecycle.ts";
import { clearOutboxTimers } from "./outbox.ts";

const { holder, mockAfterTurn } = vi.hoisted(() => ({
  holder: {
    base: undefined as ReturnType<typeof drizzle> | undefined,
    db: undefined as ReturnType<typeof drizzle> | undefined,
  },
  mockAfterTurn: vi.fn(),
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("./agent-session-summary.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./agent-session-summary.ts")>();
  return { ...actual, afterTurn: mockAfterTurn };
});

let pg: PGlite;
const db = () => holder.db!;

const realSetTimeout = globalThis.setTimeout;
let scheduledDelays: number[] = [];

const isOutboxScheduler = () =>
  (new Error().stack ?? "").includes("services/outbox.ts");

const observeBeforeCommit = (
  onBeforeCommit: (tx: Tx) => void | Promise<void>,
) => {
  const base = holder.base!;
  holder.db = new Proxy(base, {
    get(target, property, receiver) {
      if (property !== "transaction") {
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === "function"
          ? (value as (...args: unknown[]) => unknown).bind(target)
          : value;
      }
      return (callback: (tx: unknown) => Promise<unknown>) =>
        target.transaction(async (tx) => {
          const result = await callback(tx);
          await onBeforeCommit(tx as unknown as Tx);
          return result;
        });
    },
  });
};

const userMessage = (id: string) => ({
  id,
  role: "user" as const,
  parts: [{ type: "text" as const, text: "Hi" }],
});

const replyMessage = {
  id: "reply-1",
  role: "assistant" as const,
  parts: [{ type: "text" as const, text: "Hello" }],
};

const planWithAgent: ResolvedRunPlan = {
  resolved: {
    agentId: "agent-1",
    providerId: "p1",
    modelId: "m",
  },
  resolvedModelId: "m" as ConcreteModelId,
};

const seedA2aSession = () =>
  pg.exec(`
    INSERT INTO "a2a_endpoint" ("id", "workspace_id", "agent_id", "name", "description")
      VALUES ('ep-1', 'ws-1', 'agent-1', 'Helper', 'Helps');
    INSERT INTO "a2a_token" ("id", "endpoint_id", "name", "token_hash", "token_created_at", "token_expires_at")
      VALUES ('tok-1', 'ep-1', 'Client', 'h', now(), now() + interval '30 days');
    INSERT INTO "agent_session" ("id", "workspace_id", "agent_id", "status", "active_leaf_id")
      VALUES ('session-1', 'ws-1', 'agent-1', 'succeeded', NULL);
  `);

const seedPushConfig = () =>
  pg.exec(`
    INSERT INTO "a2a_task" ("id", "agent_session_id", "message_id", "endpoint_id", "token_id", "state", "status_at")
      VALUES ('task-1', 'session-1', 'msg-1', 'ep-1', 'tok-1', NULL, now());
    INSERT INTO "a2a_push_config" ("id", "task_id", "url")
      VALUES ('cfg-1', 'task-1', 'https://example.com/push');
  `);

const inboundConfig: InboundTriggerConfig = {
  inputs: [{ name: "issueKey", required: true }],
  recordKey: "issueKey",
  tokenExpiryDays: 90,
};

beforeAll(async () => {
  pg = await migratedPglite();
  await seedA2aWorkspace(pg);
  holder.base = drizzle(pg);
  holder.db = holder.base;
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  clearOutboxTimers();
  scheduledDelays = [];
  holder.db = holder.base!;
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((
    callback: (...args: unknown[]) => void,
    delay?: number,
    ...args: unknown[]
  ) => {
    if (isOutboxScheduler()) {
      scheduledDelays.push(typeof delay === "number" ? delay : 0);
    }
    return realSetTimeout(callback, delay, ...args);
  }) as typeof setTimeout);
  await pg.exec(`
    DELETE FROM "outbox";
    DELETE FROM "notification";
    DELETE FROM "webhook";
    DELETE FROM "a2a_push_config";
    DELETE FROM "a2a_task";
    DELETE FROM "trigger_run";
    DELETE FROM "trigger";
    UPDATE "agent_session" SET "active_leaf_id" = NULL;
    DELETE FROM "agent_session_message";
    DELETE FROM "agent_session";
    DELETE FROM "a2a_token";
    DELETE FROM "a2a_endpoint";
  `);
});

afterEach(() => {
  clearOutboxTimers();
  vi.restoreAllMocks();
  holder.db = holder.base!;
});

describe("follow-up work on the three known paths", () => {
  it("schedules an A2A push only after the Chat sink's terminal transaction commits", async () => {
    await seedA2aSession();
    const beforeCommit: number[] = [];
    const taskStatesBeforeCommit: (string | null)[] = [];
    observeBeforeCommit(() => {
      beforeCommit.push(scheduledDelays.length);
    });

    const message = userMessage("msg-1");
    const sink = new AgentSessionSink({
      orgId: "org-1",
      workspaceId: "ws-1",
      ownerId: "u1",
      message,
      parentId: null,
      agentId: "agent-1",
      onEnding: async (tx, status) => {
        await endTurnIn(tx, "session-1", "msg-1", status);
        const [task] = await tx
          .select({ state: a2aTaskTable.state })
          .from(a2aTaskTable);
        taskStatesBeforeCommit.push(task.state);
      },
    });
    await sink.onStart({ runId: "session-1", messages: [message] });
    await seedPushConfig();
    await sink.onResolved({ runId: "session-1", plan: planWithAgent });
    await sink.onFinish({
      runId: "session-1",
      status: "succeeded",
      messages: [message, replyMessage],
      stats: {},
    });

    expect(beforeCommit.every((count) => count === 0)).toBe(true);
    expect(scheduledDelays.length).toBeGreaterThan(0);
    expect(taskStatesBeforeCommit).toContain("completed");
    const [task] = await db()
      .select({ state: a2aTaskTable.state })
      .from(a2aTaskTable);
    expect(task.state).toBe("completed");
    const rows = await db().select().from(outboxTable);
    expect(rows).toEqual([
      expect.objectContaining({ kind: "a2a_push", status: "pending" }),
    ]);
  });

  it("schedules a suppressed Inbound Trigger's announcement only after its transaction commits", async () => {
    const [trigger] = await db()
      .insert(triggerTable)
      .values({
        id: "trig-1",
        workspaceId: "ws-1",
        agentId: "agent-1",
        type: "inbound",
        name: "Inbound",
        instruction: "Go",
        config: inboundConfig,
      })
      .returning();
    await db().insert(triggerRunTable).values({
      id: "run-old",
      triggerId: "trig-1",
      entityId: "PLAT-1",
      status: "success",
      startedAt: new Date(),
    });
    await db()
      .insert(webhookTable)
      .values({
        id: "wh-1",
        workspaceId: "ws-1",
        url: "https://example.com/hook",
        signingSecret: "secret",
        enabled: true,
        events: ["trigger_run.suppressed"],
      });
    const beforeCommit: number[] = [];
    observeBeforeCommit((_tx) => {
      beforeCommit.push(scheduledDelays.length);
    });
    const target: InboundTarget = {
      trigger,
      organizationId: "org-1",
      workspaceId: "ws-1",
      gate: "all",
      workspaceAllowed: false,
      ownerMayAct: true,
    };
    vi.stubEnv("TRIGGER_BREAKER_MAX_RUNS", "1");
    try {
      const result = await acceptInboundCall(
        target,
        inboundConfig,
        { issueKey: "PLAT-1" },
        { maxConcurrentRuns: 5, maxBodyBytes: 65536 },
      );
      expect(result.outcome).toBe("suppressed");
    } finally {
      vi.unstubAllEnvs();
    }

    expect(beforeCommit.length).toBeGreaterThan(0);
    expect(beforeCommit.every((count) => count === 0)).toBe(true);
    expect(scheduledDelays.length).toBeGreaterThan(0);
    const rows = await db().select().from(outboxTable);
    expect(rows).toEqual([
      expect.objectContaining({ kind: "webhook", status: "pending" }),
    ]);
  });

  it("schedules a bearer token notice's dispatch only after its transaction commits", async () => {
    await db().insert(triggerTable).values({
      id: "trig-1",
      workspaceId: "ws-1",
      agentId: "agent-1",
      type: "inbound",
      name: "Inbound",
      instruction: "Go",
      config: inboundConfig,
      tokenHash: "hash",
    });
    await db()
      .insert(webhookTable)
      .values({
        id: "wh-1",
        workspaceId: "ws-1",
        url: "https://example.com/hook",
        signingSecret: "secret",
        enabled: true,
        events: ["notification.created"],
      });
    const beforeCommit: number[] = [];
    observeBeforeCommit((_tx) => {
      beforeCommit.push(scheduledDelays.length);
    });

    await sendTokenNotice(
      triggerTable,
      { id: "trig-1", tokenHash: "hash", tokenNotice: null },
      "expired",
      "org-1",
      { workspaceId: "ws-1", agentId: "agent-1" },
      "Inbound trigger token has expired",
      "Regenerate the token.",
    );

    expect(beforeCommit.length).toBeGreaterThan(0);
    expect(beforeCommit.every((count) => count === 0)).toBe(true);
    expect(scheduledDelays.length).toBeGreaterThan(0);
    const [trigger] = await db().select().from(triggerTable);
    expect(trigger.tokenNotice).toBe("expired");
    const rows = await db().select().from(outboxTable);
    expect(rows).toEqual([
      expect.objectContaining({ kind: "webhook", status: "pending" }),
    ]);
  });
});

describe("an A2A Task end on a lost claim", () => {
  it("records no Task end and queues no push when the terminal write finds another claim", async () => {
    await seedA2aSession();
    const message = userMessage("msg-1");
    const first = new AgentSessionSink({
      orgId: "org-1",
      workspaceId: "ws-1",
      ownerId: "u1",
      message,
      parentId: null,
      agentId: "agent-1",
      onEnding: (tx, status) => endTurnIn(tx, "session-1", "msg-1", status),
    });
    await first.onStart({ runId: "session-1", messages: [message] });
    await seedPushConfig();
    await first.onResolved({ runId: "session-1", plan: planWithAgent });
    await pg.exec(`
      UPDATE "agent_session"
      SET "run_heartbeat_at" = now() - interval '1 day'
      WHERE "id" = 'session-1'
    `);
    const second = new AgentSessionSink({
      orgId: "org-1",
      workspaceId: "ws-1",
      ownerId: "u1",
      message: userMessage("msg-2"),
      parentId: "msg-1",
      agentId: "agent-1",
    });
    await second.onStart({
      runId: "session-1",
      messages: [message, userMessage("msg-2")],
    });
    observeBeforeCommit((_tx) => {
      expect(scheduledDelays).toEqual([]);
    });

    await first.onFinish({
      runId: "session-1",
      status: "succeeded",
      messages: [message, replyMessage],
      stats: {},
    });

    const [task] = await db().select().from(a2aTaskTable);
    expect(task.state).toBeNull();
    expect(await db().select().from(outboxTable)).toEqual([]);
    expect(scheduledDelays).toEqual([]);
  });
});
