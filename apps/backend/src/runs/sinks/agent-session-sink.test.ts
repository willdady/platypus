import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { resetMockDb, seedDb, type Row } from "../../test-utils.ts";

vi.mock("../../storage/utils.ts", () => ({
  extractFiles: vi.fn((messages: PlatypusUIMessage[]) =>
    Promise.resolve(
      messages.map((message) => ({
        ...message,
        parts: message.parts.map((part) =>
          part.type === "file" ? { ...part, url: "storage://stored" } : part,
        ),
      })),
    ),
  ),
}));

const { mockAfterTurn } = vi.hoisted(() => ({ mockAfterTurn: vi.fn() }));
vi.mock("../../services/agent-session-summary.ts", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../services/agent-session-summary.ts")
    >();
  return {
    ...actual,
    afterTurn: mockAfterTurn,
  };
});

import { TaskState } from "@a2a-js/sdk";
import {
  AgentSessionSink,
  type AgentSessionSinkParams,
} from "./agent-session-sink.ts";
import { ABORT_GRACE_MS } from "../run-lifecycle.ts";
import { RunRegistry, runRegistry } from "../run-registry.ts";
import { recoverStuckAgentSessions } from "../../jobs/scheduler.ts";
import {
  beginRun,
  gateTransactions,
  observeSink,
} from "./run-start-abort.test-fixtures.ts";
import type { Tx } from "../../index.ts";
import { a2aTask } from "../../db/schema.ts";
import type { TaskRow } from "../../services/a2a-task-state.ts";
import { endTurnIn, readTask } from "../../services/a2a-task-lifecycle.ts";
import { extractFiles } from "../../storage/utils.ts";
import { ConflictError } from "../../errors.ts";
import type { ResolvedRunPlan } from "../types.ts";
import type { PlatypusUIMessage } from "../../types.ts";
import type { ConcreteModelId } from "@platypus/schemas";

const planWithAgent: ResolvedRunPlan = {
  resolved: {
    agentId: "a1",
    providerId: "p1",
    modelId: "m1",
  },
  resolvedModelId: "m1" as ConcreteModelId,
};

const agentSessionRow = (overrides: Row = {}): Row => ({
  id: "chat-1",
  workspaceId: "ws-1",
  agentId: "a1",
  status: "succeeded",
  activeLeafId: "a0",
  ...overrides,
});

const storedRow = (
  id: string,
  parentId: string | null,
  role: "user" | "assistant",
  overrides: Row = {},
): Row => ({
  agentSessionId: "chat-1",
  id,
  parentId,
  role,
  parts: [{ type: "text", text: id }],
  metadata: null,
  deletedAt: null,
  ...overrides,
});

const workspace = [{ id: "ws-1", ownerId: "owner-1" }];

const agentSessionPkey = {
  unique: { agent_session: [{ name: "agent_session_pkey", columns: ["id"] }] },
};

const seedAgentSession = (rows: Row[] = []) =>
  seedDb(
    {
      workspace,
      agent: [{ id: "a1", workspaceId: "ws-1", organizationId: null }],
      agent_session: [agentSessionRow()],
      agent_session_message: [
        storedRow("u0", null, "user"),
        storedRow("a0", "u0", "assistant"),
        ...rows,
      ],
    },
    agentSessionPkey,
  );

const u0: PlatypusUIMessage = {
  id: "u0",
  role: "user",
  parts: [{ type: "text", text: "u0" }],
};
const a0: PlatypusUIMessage = {
  id: "a0",
  role: "assistant",
  parts: [{ type: "text", text: "a0" }],
};
const u1: PlatypusUIMessage = {
  id: "u1",
  role: "user",
  parts: [
    { type: "file", mediaType: "image/png", url: "data:image/png;base64,AA" },
    { type: "text", text: "u1" },
  ],
};
const reply = (text: string, id = "r1"): PlatypusUIMessage => ({
  id,
  role: "assistant",
  parts: [{ type: "text", text }],
});

const submitSink = (overrides: Partial<AgentSessionSinkParams> = {}) =>
  new AgentSessionSink({
    orgId: "org-1",
    workspaceId: "ws-1",
    ownerId: "owner-1",
    message: u1,
    parentId: "a0",
    agentId: "a1",
    ...overrides,
  });

const rowOf = (fake: ReturnType<typeof seedDb>, table: string, id: string) =>
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a table no test seeded or wrote is absent
  fake.tables[table]?.find((row) => row.id === id);

const runTurn = async (
  sink: AgentSessionSink,
  start: PlatypusUIMessage[],
  final: PlatypusUIMessage[],
  plan: ResolvedRunPlan = planWithAgent,
) => {
  await sink.onStart({ runId: "chat-1", messages: start });
  await sink.onResolved({ runId: "chat-1", plan });
  await sink.onFinish({
    runId: "chat-1",
    status: "succeeded",
    messages: final,
    stats: {},
  });
};

describe("AgentSessionSink", () => {
  beforeEach(() => {
    resetMockDb();
  });

  describe("onStart", () => {
    it("flips an existing Session to running and adds the message under its parent", async () => {
      const fake = seedAgentSession();

      await submitSink().onStart({ runId: "chat-1", messages: [u0, a0, u1] });

      expect(rowOf(fake, "agent_session", "chat-1")).toMatchObject({
        status: "running",
        activeLeafId: "u1",
      });
      expect(rowOf(fake, "agent_session_message", "u1")).toMatchObject({
        agentSessionId: "chat-1",
        parentId: "a0",
        role: "user",
        parts: [
          { type: "file", mediaType: "image/png", url: "storage://stored" },
          { type: "text", text: "u1" },
        ],
      });
      expect(fake.tables.agent_session_message).toHaveLength(3);
    });

    it("stores the Memory snapshot the turn supplies", async () => {
      const fake = seedAgentSession();

      await submitSink().onStart({
        runId: "chat-1",
        messages: [u0, a0, u1],
        memorySnapshot: "snapshot-json",
      });

      expect(rowOf(fake, "agent_session", "chat-1")?.memorySnapshot).toBe(
        "snapshot-json",
      );
    });

    it("clears a Session's stored Memory snapshot when the turn supplies none", async () => {
      const fake = seedAgentSession();
      const row = rowOf(fake, "agent_session", "chat-1");
      if (!row) throw new Error("Expected the seeded Session");
      row.memorySnapshot = "pinned-snapshot";

      await submitSink().onStart({ runId: "chat-1", messages: [u0, a0, u1] });

      expect(rowOf(fake, "agent_session", "chat-1")?.memorySnapshot).toBeNull();
    });

    it("creates a new Session with its first message", async () => {
      const fake = seedDb({
        workspace,
        agent: [{ id: "a1", workspaceId: "ws-1", organizationId: null }],
      });

      await submitSink({ parentId: null, agentId: "a1" }).onStart({
        runId: "chat-1",
        messages: [u1],
      });

      expect(rowOf(fake, "agent_session", "chat-1")).toMatchObject({
        workspaceId: "ws-1",
        status: "running",
        activeLeafId: "u1",
      });
      expect(rowOf(fake, "agent_session", "chat-1")).not.toHaveProperty(
        "title",
      );
      expect(rowOf(fake, "agent_session_message", "u1")?.parentId).toBeNull();
    });

    it("refuses to claim an existing Session belonging to another Agent", async () => {
      const fake = seedDb(
        {
          workspace,
          agent_session: [agentSessionRow({ agentId: "a1" })],
          agent_session_message: [storedRow("u0", null, "user")],
        },
        agentSessionPkey,
      );

      await expect(
        submitSink({ agentId: "a2", parentId: "u0" }).onStart({
          runId: "chat-1",
          messages: [u1],
        }),
      ).rejects.toThrow(ConflictError);
      expect(rowOf(fake, "agent_session", "chat-1")?.agentId).toBe("a1");
      expect(fake.tables.agent_session_message).toHaveLength(1);
    });

    it("stores the Agent on a new Session even when the turn fails before resolving", async () => {
      const fake = seedDb({
        workspace,
        agent: [{ id: "a1", workspaceId: "ws-1", organizationId: null }],
      });

      const sink = submitSink({ parentId: null, agentId: "a1" });
      await sink.onStart({ runId: "chat-1", messages: [u1] });
      await sink.onFinish({
        runId: "chat-1",
        status: "failed",
        messages: [u1],
        stats: {},
      });

      expect(rowOf(fake, "agent_session", "chat-1")).toMatchObject({
        agentId: "a1",
        status: "failed",
      });
    });

    it("writes no message and moves the leaf to the reply's message on a regenerate", async () => {
      const fake = seedAgentSession();

      await submitSink({ message: undefined, parentId: "u0" }).onStart({
        runId: "chat-1",
        messages: [u0],
      });

      expect(rowOf(fake, "agent_session", "chat-1")).toMatchObject({
        status: "running",
        activeLeafId: "u0",
      });
      expect(fake.tables.agent_session_message).toHaveLength(2);
    });

    it("fails, writing no message, on a Session id another Workspace holds", async () => {
      const fake = seedDb(
        {
          workspace,
          agent: [{ id: "a1", workspaceId: "ws-1", organizationId: null }],
          agent_session: [agentSessionRow({ workspaceId: "ws-other" })],
        },
        agentSessionPkey,
      );

      await expect(
        submitSink({ parentId: null }).onStart({
          runId: "chat-1",
          messages: [u1],
        }),
      ).rejects.toThrow(ConflictError);
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a table no test seeded or wrote is absent
      expect(fake.tables.agent_session_message ?? []).toHaveLength(0);
    });

    it("refuses, writing nothing, once the Workspace has a new Owner", async () => {
      const fake = seedDb(
        {
          workspace: [{ id: "ws-1", ownerId: "owner-2" }],
          agent: [{ id: "a1", workspaceId: "ws-1", organizationId: null }],
          agent_session: [],
        },
        agentSessionPkey,
      );

      await expect(
        submitSink({ parentId: null }).onStart({
          runId: "chat-1",
          messages: [u1],
        }),
      ).rejects.toThrow(ConflictError);
      expect(fake.tables.agent_session).toHaveLength(0);
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a table no test seeded or wrote is absent
      expect(fake.tables.agent_session_message ?? []).toHaveLength(0);
    });

    it.each([
      ["an existing Session", () => seedAgentSession()],
      [
        "a new Session another instance just created",
        () =>
          seedDb(
            {
              workspace,
              agent: [{ id: "a1", workspaceId: "ws-1", organizationId: null }],
              agent_session: [],
              agent_session_message: [],
            },
            agentSessionPkey,
          ),
      ],
    ])(
      "refuses a second turn on %s while one runs, and the loser writes nothing",
      async (_, seed) => {
        const fake = seed();
        const newSession = fake.tables.agent_session.length === 0;
        const winner = submitSink({
          parentId: newSession ? null : "a0",
          ...(newSession ? { agentId: "a1" } : {}),
        });
        await winner.onStart({ runId: "chat-1", messages: [u1] });
        const before = structuredClone(fake.tables);

        const loser = submitSink({
          message: { ...u1, id: "u2" },
          parentId: null,
          ...(newSession ? { agentId: "a1" } : {}),
        });
        await expect(
          loser.onStart({ runId: "chat-1", messages: [u1] }),
        ).rejects.toThrow(ConflictError);
        await loser.onFinish({
          runId: "chat-1",
          status: "failed",
          messages: [],
          stats: {},
        });

        expect(fake.tables).toEqual(before);
        expect(rowOf(fake, "agent_session", "chat-1")?.status).toBe("running");
      },
    );
  });

  describe("answered tool approvals", () => {
    const call = (state: string, approval: Record<string, unknown>) => ({
      type: "tool-wipe",
      toolCallId: "tc1",
      state,
      input: {},
      approval: { id: "ap1", ...approval },
    });
    const waitingParts = [call("approval-requested", {})];
    const answered: PlatypusUIMessage = {
      ...a0,
      parts: [call("approval-responded", { approved: true })],
    } as unknown as PlatypusUIMessage;
    const resumeSink = () =>
      submitSink({ message: undefined, parentId: "a0", answered: [answered] });

    it("writes the answers with the claim", async () => {
      const fake = seedAgentSession();
      rowOf(fake, "agent_session_message", "a0")!.parts = waitingParts;

      await resumeSink().onStart({ runId: "chat-1", messages: [u0, answered] });

      expect(rowOf(fake, "agent_session_message", "a0")?.parts).toEqual(
        answered.parts,
      );
      expect(rowOf(fake, "agent_session", "chat-1")?.activeLeafId).toBe("a0");
    });

    it("refuses a resume whose approvals another turn has answered", async () => {
      const fake = seedAgentSession();
      const already = [call("output-available", { approved: true })];
      rowOf(fake, "agent_session_message", "a0")!.parts = already;

      await expect(
        resumeSink().onStart({ runId: "chat-1", messages: [u0, answered] }),
      ).rejects.toBeInstanceOf(ConflictError);
      expect(rowOf(fake, "agent_session_message", "a0")?.parts).toEqual(
        already,
      );
      expect(rowOf(fake, "agent_session", "chat-1")?.status).not.toBe(
        "running",
      );
    });

    it("leaves a reply another turn has answered when a new message moves on", async () => {
      const fake = seedAgentSession();
      const already = [call("output-available", { approved: true })];
      rowOf(fake, "agent_session_message", "a0")!.parts = already;

      await submitSink({ answered: [answered] }).onStart({
        runId: "chat-1",
        messages: [u0, answered, u1],
      });

      expect(rowOf(fake, "agent_session_message", "a0")?.parts).toEqual(
        already,
      );
      expect(rowOf(fake, "agent_session", "chat-1")?.status).toBe("running");
    });
  });

  describe("run heartbeat", () => {
    const t0 = new Date("2026-08-30T12:00:00.000Z");
    const at = (seconds: number) => new Date(t0.getTime() + seconds * 1000);

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(t0);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("stamps the claim, then every 15 seconds until the run ends", async () => {
      const fake = seedAgentSession();
      const sink = submitSink();

      await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
      expect(rowOf(fake, "agent_session", "chat-1")?.runHeartbeatAt).toEqual(
        t0,
      );

      await vi.advanceTimersByTimeAsync(15_000);
      expect(rowOf(fake, "agent_session", "chat-1")?.runHeartbeatAt).toEqual(
        at(15),
      );
      await vi.advanceTimersByTimeAsync(15_000);
      expect(rowOf(fake, "agent_session", "chat-1")?.runHeartbeatAt).toEqual(
        at(30),
      );

      await sink.onFinish({
        runId: "chat-1",
        status: "succeeded",
        messages: [u0, a0, u1],
        stats: {},
      });
      await vi.advanceTimersByTimeAsync(60_000);

      expect(rowOf(fake, "agent_session", "chat-1")?.runHeartbeatAt).toEqual(
        at(30),
      );
    });

    it("takes a Session whose run's heartbeat is a minute old", async () => {
      const fake = seedAgentSession();
      Object.assign(rowOf(fake, "agent_session", "chat-1")!, {
        status: "running",
        runHeartbeatAt: t0,
      });
      vi.setSystemTime(at(61));

      await submitSink().onStart({ runId: "chat-1", messages: [u0, a0, u1] });

      expect(rowOf(fake, "agent_session", "chat-1")).toMatchObject({
        status: "running",
        activeLeafId: "u1",
        runHeartbeatAt: at(61),
      });
    });

    it("refuses a Session whose run's heartbeat is fresh", async () => {
      const fake = seedAgentSession();
      Object.assign(rowOf(fake, "agent_session", "chat-1")!, {
        status: "running",
        runHeartbeatAt: t0,
      });
      vi.setSystemTime(at(59));

      await expect(
        submitSink().onStart({ runId: "chat-1", messages: [u0, a0, u1] }),
      ).rejects.toThrow(ConflictError);
      expect(fake.tables.agent_session_message).toHaveLength(2);
    });
  });

  describe("onProgress + FlushScheduler", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("coalesces rapid bumps into a single flush of the reply", async () => {
      const fake = seedAgentSession();
      const sink = submitSink({ flushIntervalMs: 100 });
      await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
      await sink.onResolved({ runId: "chat-1", plan: planWithAgent });

      const update = vi.spyOn(
        fake.handle as { transaction: () => unknown },
        "transaction",
      );
      const messages = [u0, a0, u1, reply("partial")];
      await sink.onProgress({ runId: "chat-1", messages, stats: {} });
      await sink.onProgress({ runId: "chat-1", messages, stats: {} });
      await sink.onProgress({ runId: "chat-1", messages, stats: {} });
      expect(update).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(100);

      expect(update).toHaveBeenCalledTimes(1);
      expect(rowOf(fake, "agent_session_message", "r1")).toMatchObject({
        parentId: "u1",
        role: "assistant",
        parts: [{ type: "text", text: "partial" }],
      });
      expect(rowOf(fake, "agent_session", "chat-1")).toMatchObject({
        status: "running",
        activeLeafId: "r1",
      });
    });

    it("writes the reply at once on the run's first output", async () => {
      const fake = seedAgentSession();
      const sink = submitSink({ flushIntervalMs: 5_000 });
      await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
      await sink.onResolved({ runId: "chat-1", plan: planWithAgent });

      await sink.onOutput({
        runId: "chat-1",
        messages: [u0, a0, u1, reply("He")],
      });

      expect(rowOf(fake, "agent_session_message", "r1")).toMatchObject({
        parentId: "u1",
        role: "assistant",
        parts: [{ type: "text", text: "He" }],
      });
      expect(rowOf(fake, "agent_session", "chat-1")).toMatchObject({
        status: "running",
        activeLeafId: "r1",
      });
    });

    it("keeps the scheduler's cadence for progress after the first output", async () => {
      const fake = seedAgentSession();
      const sink = submitSink({ flushIntervalMs: 100 });
      await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
      await sink.onResolved({ runId: "chat-1", plan: planWithAgent });
      await sink.onOutput({
        runId: "chat-1",
        messages: [u0, a0, u1, reply("He")],
      });

      const update = vi.spyOn(
        fake.handle as { transaction: () => unknown },
        "transaction",
      );
      const messages = [u0, a0, u1, reply("Hello")];
      await sink.onProgress({ runId: "chat-1", messages, stats: {} });
      await sink.onProgress({ runId: "chat-1", messages, stats: {} });
      expect(update).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(100);
      expect(update).toHaveBeenCalledTimes(1);
    });

    it("dispose cancels pending flush in onFinish (no extra writes)", async () => {
      const fake = seedAgentSession();
      const sink = submitSink({ flushIntervalMs: 1000 });
      await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
      await sink.onResolved({ runId: "chat-1", plan: planWithAgent });
      await sink.onProgress({
        runId: "chat-1",
        messages: [u0, a0, u1, reply("partial")],
        stats: {},
      });

      await sink.onFinish({
        runId: "chat-1",
        status: "succeeded",
        messages: [u0, a0, u1, reply("done")],
        stats: {},
      });

      const update = vi.spyOn(
        fake.handle as { transaction: () => unknown },
        "transaction",
      );
      await vi.advanceTimersByTimeAsync(2000);
      expect(update).not.toHaveBeenCalled();
      expect(rowOf(fake, "agent_session_message", "r1")?.parts).toEqual([
        { type: "text", text: "done" },
      ]);
    });

    it("reuses a stored data-URL file's storage URL on later flushes", async () => {
      vi.mocked(extractFiles).mockClear();
      seedAgentSession();
      const sink = submitSink({ flushIntervalMs: 100, message: undefined });
      await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
      await sink.onResolved({ runId: "chat-1", plan: planWithAgent });

      const imageReply: PlatypusUIMessage = {
        id: "r1",
        role: "assistant",
        parts: [
          {
            type: "file",
            mediaType: "image/png",
            url: "data:image/png;base64,AAAA",
          },
          { type: "text", text: "done" },
        ],
      };
      await sink.onProgress({
        runId: "chat-1",
        messages: [u0, a0, u1, imageReply],
        stats: {},
      });
      await vi.advanceTimersByTimeAsync(100);

      const firstInput = vi.mocked(extractFiles).mock.calls[0][0];
      expect(
        firstInput.at(-1)?.parts.find((p) => p.type === "file"),
      ).toMatchObject({ url: "data:image/png;base64,AAAA" });

      await sink.onProgress({
        runId: "chat-1",
        messages: [u0, a0, u1, { ...imageReply }],
        stats: {},
      });
      await vi.advanceTimersByTimeAsync(100);

      const secondInput = vi.mocked(extractFiles).mock.calls[1][0];
      expect(
        secondInput.at(-1)?.parts.find((p) => p.type === "file"),
      ).toMatchObject({ url: "storage://stored" });

      await sink.onProgress({
        runId: "chat-1",
        messages: [u0, a0, u1, { ...imageReply, id: "r2" }],
        stats: {},
      });
      await vi.advanceTimersByTimeAsync(100);

      const thirdInput = vi.mocked(extractFiles).mock.calls[2][0];
      expect(
        thirdInput.at(-1)?.parts.find((p) => p.type === "file"),
      ).toMatchObject({ url: "data:image/png;base64,AAAA" });
    });
  });

  describe("the rows a turn writes", () => {
    it("stores the message and reply without NUL, lone surrogates as U+FFFD", async () => {
      const fake = seedAgentSession();
      const message: PlatypusUIMessage = {
        id: "u1",
        role: "user",
        parts: [{ type: "text", text: "lo\u0000gs" }],
      };
      const tool = (output: string) =>
        ({
          type: "tool-readLogs",
          toolCallId: "call-1",
          state: "output-available",
          input: {},
          output,
        }) as unknown as PlatypusUIMessage["parts"][number];
      const final: PlatypusUIMessage = {
        id: "r1",
        role: "assistant",
        parts: [
          tool("line\u0000one"),
          { type: "text", text: "cut \uD83D" },
          { type: "text", text: "\uDE00 cut" },
        ],
      };

      await runTurn(
        submitSink({ message }),
        [u0, a0, message],
        [u0, a0, message, final],
      );

      expect(rowOf(fake, "agent_session_message", "u1")?.parts).toEqual([
        { type: "text", text: "logs" },
      ]);
      expect(rowOf(fake, "agent_session_message", "r1")?.parts).toEqual([
        tool("lineone"),
        { type: "text", text: "cut �" },
        { type: "text", text: "� cut" },
      ]);
      expect(rowOf(fake, "agent_session", "chat-1")?.status).toBe("succeeded");
    });

    it("never rewrites a row from history", async () => {
      const fake = seedAgentSession();
      const rewritten = {
        ...a0,
        parts: [{ type: "text" as const, text: "!" }],
      };

      await runTurn(
        submitSink(),
        [u0, rewritten, u1],
        [u0, rewritten, u1, reply("r1")],
      );

      expect(rowOf(fake, "agent_session_message", "a0")?.parts).toEqual([
        { type: "text", text: "a0" },
      ]);
    });

    it("writes a /skill turn as two rows: the message and the seeded reply", async () => {
      vi.useFakeTimers();
      try {
        const fake = seedAgentSession();
        const loadSkill = {
          type: "tool-loadSkill",
          toolCallId: "call-1",
          state: "output-available",
          input: { name: "blog-post" },
          output: { name: "blog-post", body: "Write a blog post." },
        } as unknown as PlatypusUIMessage["parts"][number];
        const seeded: PlatypusUIMessage = {
          id: "seed-1",
          role: "assistant",
          parts: [loadSkill],
        };
        const sink = submitSink({ flushIntervalMs: 100 });
        await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1, seeded] });
        await sink.onResolved({ runId: "chat-1", plan: planWithAgent });

        await sink.onProgress({
          runId: "chat-1",
          messages: [u0, a0, u1, seeded],
          stats: {},
        });
        await vi.advanceTimersByTimeAsync(100);
        expect(rowOf(fake, "agent_session_message", "seed-1")?.parts).toEqual([
          loadSkill,
        ]);

        await sink.onFinish({
          runId: "chat-1",
          status: "succeeded",
          messages: [
            u0,
            a0,
            u1,
            {
              ...seeded,
              parts: [loadSkill, { type: "text", text: "Otters." }],
            },
          ],
          stats: {},
        });

        expect(fake.tables.agent_session_message.map((row) => row.id)).toEqual([
          "u0",
          "a0",
          "u1",
          "seed-1",
        ]);
        expect(rowOf(fake, "agent_session_message", "seed-1")).toMatchObject({
          parentId: "u1",
          parts: [loadSkill, { type: "text", text: "Otters." }],
        });
        expect(rowOf(fake, "agent_session", "chat-1")?.activeLeafId).toBe(
          "seed-1",
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("hangs a regenerated reply beside the old one", async () => {
      const fake = seedAgentSession();

      await runTurn(
        submitSink({ message: undefined, parentId: "u0" }),
        [u0],
        [u0, reply("again", "a0b")],
      );

      expect(rowOf(fake, "agent_session_message", "a0")?.parts).toEqual([
        { type: "text", text: "a0" },
      ]);
      expect(rowOf(fake, "agent_session_message", "a0b")).toMatchObject({
        parentId: "u0",
        role: "assistant",
      });
      expect(rowOf(fake, "agent_session", "chat-1")?.activeLeafId).toBe("a0b");
    });

    it("writes no reply for a turn that ended before one began", async () => {
      const fake = seedAgentSession();

      await runTurn(submitSink(), [u0, a0, u1], [u0, a0, u1]);

      expect(fake.tables.agent_session_message).toHaveLength(3);
      expect(rowOf(fake, "agent_session", "chat-1")?.activeLeafId).toBe("u1");
    });

    it("puts the leaf back on a regenerate that ended before a reply began", async () => {
      const fake = seedAgentSession();

      await runTurn(
        submitSink({ message: undefined, parentId: "u0" }),
        [u0],
        [u0],
      );

      expect(fake.tables.agent_session_message).toHaveLength(2);
      expect(rowOf(fake, "agent_session", "chat-1")?.activeLeafId).toBe("a0");
    });

    it("does not bring back a reply deleted since the last write", async () => {
      const deletedAt = new Date("2026-01-01T00:00:00Z");
      const fake = seedAgentSession([
        storedRow("u1", "a0", "user"),
        storedRow("r1", "u1", "assistant", { deletedAt }),
      ]);
      const sink = submitSink({ message: undefined, parentId: "u1" });
      await sink.onResolved({ runId: "chat-1", plan: planWithAgent });
      await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });

      await sink.onFinish({
        runId: "chat-1",
        status: "succeeded",
        messages: [u0, a0, u1, reply("final")],
        stats: {},
      });

      expect(rowOf(fake, "agent_session_message", "r1")).toMatchObject({
        parts: [{ type: "text", text: "final" }],
        deletedAt,
      });
    });

    it("does not recreate a Session deleted mid-run", async () => {
      const fake = seedAgentSession();
      const sink = submitSink();
      await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
      await sink.onResolved({ runId: "chat-1", plan: planWithAgent });
      fake.tables.agent_session.length = 0;

      await sink.onFinish({
        runId: "chat-1",
        status: "succeeded",
        messages: [u0, a0, u1, reply("r1")],
        stats: {},
      });

      expect(fake.tables.agent_session).toHaveLength(0);
    });
  });

  describe("onFinish — agent path", () => {
    it("writes status=succeeded without changing an existing Session's Agent", async () => {
      const fake = seedDb(
        {
          workspace,
          agent: [{ id: "a1", workspaceId: "ws-1", organizationId: null }],
          agent_session: [agentSessionRow({ agentId: "a1" })],
        },
        agentSessionPkey,
      );

      await runTurn(
        submitSink({ agentId: "a1" }),
        [u0, a0, u1],
        [u0, a0, u1, reply("r1")],
      );

      expect(rowOf(fake, "agent_session", "chat-1")).toMatchObject({
        status: "succeeded",
        agentId: "a1",
      });
    });

    it("persists per-turn message metadata on the reply's row", async () => {
      const fake = seedAgentSession();
      const cappedFileParts = [
        { label: "notes.txt", includedChars: 20, totalChars: 40 },
      ];
      const answered: PlatypusUIMessage = {
        ...reply("Answered without searching."),
        metadata: { agentId: "a1", searchUnavailable: true, cappedFileParts },
      };

      await runTurn(submitSink(), [u0, a0, u1], [u0, a0, u1, answered]);

      expect(rowOf(fake, "agent_session_message", "r1")?.metadata).toEqual({
        agentId: "a1",
        searchUnavailable: true,
        cappedFileParts,
      });
    });

    it("writes status=cancelled when the run was cancelled", async () => {
      const fake = seedAgentSession();
      const sink = submitSink();
      await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
      await sink.onResolved({ runId: "chat-1", plan: planWithAgent });
      await sink.onFinish({
        runId: "chat-1",
        status: "cancelled",
        messages: [u0, a0, u1],
        stats: {},
      });

      expect(rowOf(fake, "agent_session", "chat-1")?.status).toBe("cancelled");
    });

    it("still writes the terminal status when storing the reply's files fails", async () => {
      const fake = seedAgentSession();
      const sink = submitSink();
      await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
      await sink.onResolved({ runId: "chat-1", plan: planWithAgent });
      vi.mocked(extractFiles).mockRejectedValueOnce(new Error("storage down"));
      await sink.onFinish({
        runId: "chat-1",
        status: "succeeded",
        messages: [u0, a0, u1, reply("r1")],
        stats: {},
      });

      expect(rowOf(fake, "agent_session", "chat-1")?.status).toBe("failed");
      expect(rowOf(fake, "agent_session_message", "r1")).toBeUndefined();
    });
  });

  describe("onFinish — no plan (resolution failed)", () => {
    it("updates only the status, keeping the stored message", async () => {
      const fake = seedAgentSession();
      const sink = submitSink();
      await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
      await sink.onFinish({
        runId: "chat-1",
        status: "failed",
        messages: [u0, a0, u1, reply("never")],
        stats: {},
      });

      expect(rowOf(fake, "agent_session", "chat-1")).toMatchObject({
        status: "failed",
        activeLeafId: "u1",
      });
      expect(rowOf(fake, "agent_session_message", "r1")).toBeUndefined();
      expect(rowOf(fake, "agent_session", "chat-1")?.agentId).toBe("a1");
    });

    it("puts the leaf back on a regenerate", async () => {
      const fake = seedAgentSession();
      const sink = submitSink({ message: undefined, parentId: "u0" });
      await sink.onStart({ runId: "chat-1", messages: [u0] });
      await sink.onFinish({
        runId: "chat-1",
        status: "failed",
        messages: [u0],
        stats: {},
      });

      expect(rowOf(fake, "agent_session", "chat-1")).toMatchObject({
        status: "failed",
        activeLeafId: "a0",
      });
    });
  });

  describe("a turn's end, against a claim of the next turn", () => {
    const insertTask = (id: string, messageId: string) => async (tx: Tx) => {
      await tx.insert(a2aTask).values({
        id,
        agentSessionId: "chat-1",
        messageId,
        endpointId: "ep-1",
        tokenId: "tok-1",
        state: null,
        replyId: null,
        statusAt: new Date(),
        createdAt: new Date(),
      });
    };

    const endTask =
      (messageId: string): AgentSessionSinkParams["onEnding"] =>
      (tx, status) =>
        endTurnIn(tx, "chat-1", messageId, status);

    const claimAfterCommit = (
      fake: ReturnType<typeof seedDb>,
      claim: () => Promise<void>,
    ) => {
      const handle = fake.handle as {
        transaction: (callback: (tx: unknown) => Promise<unknown>) => unknown;
      };
      const transaction = handle.transaction;
      handle.transaction = async (callback) => {
        handle.transaction = transaction;
        const result = await transaction(callback);
        await claim();
        return result;
      };
    };

    const readTaskRow = (fake: ReturnType<typeof seedDb>, id: string) =>
      readTask(rowOf(fake, "a2a_task", id) as TaskRow);

    const u2: PlatypusUIMessage = {
      id: "u2",
      role: "user",
      parts: [{ type: "text", text: "u2" }],
    };

    it("never reads the next turn's Task failed when a regenerate that wrote no reply ends", async () => {
      const fake = seedAgentSession();
      const regenerate = submitSink({
        message: undefined,
        parentId: "u0",
        onEnding: endTask("u0"),
      });
      await regenerate.onStart({ runId: "chat-1", messages: [u0] });
      await regenerate.onResolved({ runId: "chat-1", plan: planWithAgent });
      const next = submitSink({
        message: u2,
        parentId: "a0",
        onClaimed: insertTask("task-2", "u2"),
      });
      claimAfterCommit(fake, () =>
        next.onStart({ runId: "chat-1", messages: [u0, a0, u2] }),
      );

      await regenerate.onFinish({
        runId: "chat-1",
        status: "cancelled",
        messages: [u0],
        stats: {},
      });

      expect(rowOf(fake, "agent_session", "chat-1")).toMatchObject({
        status: "running",
        activeLeafId: "u2",
      });
      expect((await readTaskRow(fake, "task-2")).status!.state).toBe(
        TaskState.TASK_STATE_SUBMITTED,
      );
      await next.onFinish({
        runId: "chat-1",
        status: "cancelled",
        messages: [u0, a0, u2],
        stats: {},
      });
    });

    it("never reads a canceled turn's Task completed for the reply it began", async () => {
      const fake = seedAgentSession();
      fake.tables.a2a_task = [];
      const canceled = submitSink({
        onClaimed: insertTask("task-1", "u1"),
        onEnding: endTask("u1"),
      });
      await canceled.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
      await canceled.onResolved({ runId: "chat-1", plan: planWithAgent });
      const next = submitSink({
        message: u2,
        parentId: "r1",
        onClaimed: insertTask("task-2", "u2"),
      });
      claimAfterCommit(fake, () =>
        next.onStart({
          runId: "chat-1",
          messages: [u0, a0, u1, reply("Let me ch"), u2],
        }),
      );

      await canceled.onFinish({
        runId: "chat-1",
        status: "cancelled",
        messages: [u0, a0, u1, reply("Let me ch")],
        stats: {},
      });

      expect(rowOf(fake, "agent_session", "chat-1")?.activeLeafId).toBe("u2");
      expect((await readTaskRow(fake, "task-1")).status!.state).toBe(
        TaskState.TASK_STATE_CANCELED,
      );
      expect(rowOf(fake, "a2a_task", "task-1")).toMatchObject({
        state: "canceled",
        replyId: "r1",
      });
      await next.onFinish({
        runId: "chat-1",
        status: "cancelled",
        messages: [u0, a0, u1, reply("Let me ch"), u2],
        stats: {},
      });
    });

    it("still ends the Session when the turn's end cannot be recorded", async () => {
      const fake = seedAgentSession();
      const sink = submitSink({
        onEnding: () => Promise.reject(new Error("db down")),
      });
      await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
      await sink.onResolved({ runId: "chat-1", plan: planWithAgent });

      await sink.onFinish({
        runId: "chat-1",
        status: "succeeded",
        messages: [u0, a0, u1, reply("r1")],
        stats: {},
      });

      expect(rowOf(fake, "agent_session", "chat-1")?.status).toBe("failed");
    });
  });

  describe("onFinish — after-turn Transcript summary", () => {
    const withReading = (
      inputTokens: number,
      summaryId?: string,
    ): PlatypusUIMessage => ({
      ...reply("r1"),
      metadata: {
        contextOccupancy: { inputTokens, outputTokens: 100 },
        ...(summaryId ? { summaryId } : {}),
      },
    });

    const runWith = async (
      plan: ResolvedRunPlan,
      final: PlatypusUIMessage[],
    ) => {
      const sink = submitSink();
      await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
      await sink.onResolved({ runId: "chat-1", plan });
      await sink.onFinish({
        runId: "chat-1",
        status: "succeeded",
        messages: final,
        stats: {},
      });
    };

    beforeEach(() => {
      mockAfterTurn.mockReset();
    });

    const windowed: ResolvedRunPlan = {
      ...planWithAgent,
      contextWindow: 10_000,
    };

    it("hands the finished path, window and the Session's own Agent source to afterTurn", async () => {
      seedAgentSession();
      const final = [u0, a0, u1, withReading(8_100)];
      await runWith(windowed, final);

      expect(mockAfterTurn).toHaveBeenCalledTimes(1);
      const args = mockAfterTurn.mock.calls[0][0] as {
        agentSessionId: string;
        orgId: string;
        workspaceId: string;
        path: PlatypusUIMessage[];
        contextWindow?: number;
        source: unknown;
      };
      expect(args).toMatchObject({
        agentSessionId: "chat-1",
        orgId: "org-1",
        workspaceId: "ws-1",
        contextWindow: 10_000,
        source: { agentId: "a1" },
      });
      expect(args.path.map((message) => message.id)).toEqual(
        final.map((message) => message.id),
      );
    });

    it("does not schedule when no plan resolved", async () => {
      seedAgentSession();
      const sink = submitSink();
      await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
      await sink.onFinish({
        runId: "chat-1",
        status: "succeeded",
        messages: [u0, a0, u1, withReading(8_100)],
        stats: {},
      });

      expect(mockAfterTurn).not.toHaveBeenCalled();
    });

    it("schedules after a cancelled turn that stored its reply", async () => {
      seedAgentSession();
      const sink = submitSink();
      await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
      await sink.onResolved({ runId: "chat-1", plan: windowed });
      await sink.onFinish({
        runId: "chat-1",
        status: "cancelled",
        messages: [u0, a0, u1, withReading(8_100)],
        stats: {},
      });

      expect(mockAfterTurn).toHaveBeenCalledTimes(1);
    });

    it("does not schedule when the reply could not be stored", async () => {
      seedAgentSession();
      const sink = submitSink();
      await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
      await sink.onResolved({ runId: "chat-1", plan: windowed });
      vi.mocked(extractFiles).mockRejectedValueOnce(new Error("storage down"));
      await sink.onFinish({
        runId: "chat-1",
        status: "succeeded",
        messages: [u0, a0, u1, withReading(8_100)],
        stats: {},
      });

      expect(mockAfterTurn).not.toHaveBeenCalled();
    });
  });
});

describe("AgentSessionSink — a Trigger run's Session", () => {
  beforeEach(() => {
    resetMockDb();
    mockAfterTurn.mockReset();
  });

  const instruction: PlatypusUIMessage = {
    id: "m-user",
    role: "user",
    parts: [{ type: "text", text: "Summarise the board" }],
  };

  it("creates the Session bound to its run with the run's messages, and never titles or summarises it", async () => {
    const fake = seedDb(
      {
        workspace,
        agent: [{ id: "a1", workspaceId: "ws-1", organizationId: null }],
      },
      agentSessionPkey,
    );
    const sink = submitSink({
      message: instruction,
      parentId: null,
      newAgentSession: {
        agentId: "a1",
        triggerRunId: "chat-1",
      },
    });

    await runTurn(sink, [instruction], [instruction, reply("done")], {
      ...planWithAgent,
      contextWindow: 10,
    });

    expect(rowOf(fake, "agent_session", "chat-1")).toMatchObject({
      triggerRunId: "chat-1",
      agentId: "a1",
      status: "succeeded",
      activeLeafId: "r1",
    });
    expect(rowOf(fake, "agent_session", "chat-1")).not.toHaveProperty("tags");
    expect(rowOf(fake, "agent_session_message", "m-user")).toMatchObject({
      role: "user",
      parentId: null,
    });
    expect(rowOf(fake, "agent_session_message", "r1")).toMatchObject({
      role: "assistant",
      parentId: "m-user",
    });
    expect(mockAfterTurn).not.toHaveBeenCalled();
  });
});

describe("AgentSessionSink — a delegated task's Session", () => {
  beforeEach(() => {
    resetMockDb();
    mockAfterTurn.mockReset();
  });

  const instruction: PlatypusUIMessage = {
    id: "m-task",
    role: "user",
    parts: [{ type: "text", text: "Audit the board" }],
  };

  it("creates the Session bound to its parent with its task and reply, and never summarises it", async () => {
    const fake = seedDb({
      workspace,
      agent: [{ id: "a1", workspaceId: "ws-1", organizationId: null }],
      agent_session: [{ id: "parent-1", workspaceId: "ws-1", agentId: "a1" }],
    });
    const sink = submitSink({
      message: instruction,
      parentId: null,
      newAgentSession: {
        agentId: "a1",
        parentAgentSessionId: "parent-1",
      },
    });

    await runTurn(sink, [instruction], [instruction, reply("done")], {
      ...planWithAgent,
      contextWindow: 10,
    });

    expect(rowOf(fake, "agent_session", "chat-1")).toMatchObject({
      parentAgentSessionId: "parent-1",
      agentId: "a1",
      status: "succeeded",
      memorySnapshot: null,
      activeLeafId: "r1",
    });
    expect(rowOf(fake, "agent_session_message", "m-task")).toMatchObject({
      role: "user",
      parentId: null,
    });
    expect(rowOf(fake, "agent_session_message", "r1")).toMatchObject({
      role: "assistant",
      parentId: "m-task",
    });
    expect(mockAfterTurn).not.toHaveBeenCalled();
  });
});

describe("AgentSessionSink — a run stopped while onStart is still committing", () => {
  beforeEach(() => {
    resetMockDb();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-30T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("finishes the Session once the claim lands, and the next turn is accepted", async () => {
    const fake = seedAgentSession();
    const gate = gateTransactions(fake);
    const registry = new RunRegistry();
    const sink = submitSink();
    const { order, finished } = observeSink(sink);
    const { started } = beginRun(sink, registry, "chat-1", [u0, a0, u1]);

    expect(registry.cancel("chat-1")).toBe(true);
    await vi.advanceTimersByTimeAsync(ABORT_GRACE_MS);

    expect(order).toEqual(["onStart:begin"]);

    gate.resolve();
    await started;
    await finished;
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(ABORT_GRACE_MS);

    expect(order).toEqual(["onStart:begin", "onStart:committed", "onFinish"]);
    expect(order.filter((entry) => entry === "onFinish")).toHaveLength(1);
    expect(rowOf(fake, "agent_session", "chat-1")?.status).toBe("cancelled");
    expect(vi.getTimerCount()).toBe(0);
    expect(registry.has("chat-1")).toBe(false);

    const u2: PlatypusUIMessage = {
      id: "u2",
      role: "user",
      parts: [{ type: "text", text: "u2" }],
    };
    const next = submitSink({ message: u2, parentId: "u1" });
    await expect(
      next.onStart({ runId: "chat-1", messages: [u0, a0, u1, u2] }),
    ).resolves.toBeUndefined();
    await next.onFinish({
      runId: "chat-1",
      status: "cancelled",
      messages: [u0, a0, u1, u2],
      stats: {},
    });
  });
});

describe("AgentSessionSink — a run that lost its claim", () => {
  const t0 = new Date("2026-08-30T12:00:00.000Z");
  const at = (seconds: number) => new Date(t0.getTime() + seconds * 1000);
  const u2: PlatypusUIMessage = {
    id: "u2",
    role: "user",
    parts: [{ type: "text", text: "u2" }],
  };

  beforeEach(() => {
    resetMockDb();
    mockAfterTurn.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(t0);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const startA = async (overrides: Partial<AgentSessionSinkParams> = {}) => {
    const onEnding = vi.fn(() => Promise.resolve());
    const onEnded = vi.fn();
    const a = submitSink({ onEnding, onEnded, ...overrides });
    await a.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
    await a.onResolved({ runId: "chat-1", plan: planWithAgent });
    return { a, onEnding, onEnded };
  };

  const pauseA = (fake: ReturnType<typeof seedDb>) => {
    // why: a paused process misses its beats; only the stale stamp is needed here
    rowOf(fake, "agent_session", "chat-1")!.runHeartbeatAt = t0;
    vi.setSystemTime(at(61));
  };

  it("writes nothing and reports no end after another run claims the Session", async () => {
    const fake = seedAgentSession();
    const { a, onEnding, onEnded } = await startA();
    pauseA(fake);
    const b = submitSink({ message: u2, parentId: "a0" });
    await b.onStart({ runId: "chat-1", messages: [u0, a0, u2] });

    await a.onFinish({
      runId: "chat-1",
      status: "succeeded",
      messages: [u0, a0, u1, reply("from A")],
      stats: {},
    });

    expect(rowOf(fake, "agent_session", "chat-1")).toMatchObject({
      status: "running",
      activeLeafId: "u2",
    });
    expect(rowOf(fake, "agent_session_message", "r1")).toBeUndefined();
    expect(onEnding).not.toHaveBeenCalled();
    expect(onEnded).not.toHaveBeenCalled();
    expect(mockAfterTurn).not.toHaveBeenCalled();
    await b.onFinish({
      runId: "chat-1",
      status: "cancelled",
      messages: [u0, a0, u2],
      stats: {},
    });
  });

  it("releases held resources exactly once when the claim is lost, without reporting an end", async () => {
    const fake = seedAgentSession();
    const onEnding = vi.fn(() => Promise.resolve());
    const onEnded = vi.fn();
    const onRelease = vi.fn();
    const a = submitSink({ onEnding, onEnded, onRelease });
    await a.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
    await a.onResolved({ runId: "chat-1", plan: planWithAgent });
    pauseA(fake);
    const b = submitSink({ message: u2, parentId: "a0" });
    await b.onStart({ runId: "chat-1", messages: [u0, a0, u2] });

    await a.onFinish({
      runId: "chat-1",
      status: "succeeded",
      messages: [u0, a0, u1, reply("from A")],
      stats: {},
    });

    expect(onRelease).toHaveBeenCalledTimes(1);
    expect(onEnded).not.toHaveBeenCalled();
    expect(onEnding).not.toHaveBeenCalled();
    await b.onFinish({
      runId: "chat-1",
      status: "cancelled",
      messages: [u0, a0, u2],
      stats: {},
    });
    expect(onRelease).toHaveBeenCalledTimes(1);
  });

  it("leaves the new run's heartbeat alone", async () => {
    const fake = seedAgentSession();
    const { a } = await startA();
    pauseA(fake);
    // why: B's claim written by hand, so no beat of B's lands beside A's
    Object.assign(rowOf(fake, "agent_session", "chat-1")!, {
      runClaim: "claim-b",
      runHeartbeatAt: at(61),
    });

    await vi.advanceTimersByTimeAsync(15_000);

    expect(rowOf(fake, "agent_session", "chat-1")!.runHeartbeatAt).toEqual(
      at(61),
    );
    await a.onFinish({
      runId: "chat-1",
      status: "cancelled",
      messages: [u0, a0, u1],
      stats: {},
    });
  });

  it("keeps a Session recovery failed, and reports no end", async () => {
    const fake = seedAgentSession();
    const { a, onEnding, onEnded } = await startA();
    pauseA(fake);
    await recoverStuckAgentSessions();
    expect(rowOf(fake, "agent_session", "chat-1")?.status).toBe("failed");

    await a.onProgress({
      runId: "chat-1",
      messages: [u0, a0, u1, reply("from A")],
      stats: {},
    });
    await a.onOutput({
      runId: "chat-1",
      messages: [u0, a0, u1, reply("from A")],
    });
    expect(rowOf(fake, "agent_session", "chat-1")?.status).toBe("failed");

    await a.onFinish({
      runId: "chat-1",
      status: "succeeded",
      messages: [u0, a0, u1, reply("from A")],
      stats: {},
    });

    expect(rowOf(fake, "agent_session", "chat-1")?.status).toBe("failed");
    expect(onEnding).not.toHaveBeenCalled();
    expect(onEnded).not.toHaveBeenCalled();
  });

  it("aborts its own run when a write finds the claim gone", async () => {
    const fake = seedAgentSession();
    const handle = runRegistry.register("chat-1");
    try {
      const { a } = await startA();
      pauseA(fake);
      await recoverStuckAgentSessions();

      await a.onOutput({
        runId: "chat-1",
        messages: [u0, a0, u1, reply("from A")],
      });

      expect(handle.signal.aborted).toBe(true);
    } finally {
      runRegistry.unregister("chat-1");
    }
  });

  it("does not abort a newer turn under the same run id when the stale turn loses its claim", async () => {
    const fake = seedAgentSession();
    // why: the registry entry now belongs to the next turn (u2), while sink A was turn u1
    const handle = runRegistry.register("chat-1", { turnId: "u2" });
    try {
      const { a } = await startA({ turnId: "u1" });
      pauseA(fake);
      await recoverStuckAgentSessions();

      await a.onOutput({
        runId: "chat-1",
        messages: [u0, a0, u1, reply("from A")],
      });

      expect(handle.signal.aborted).toBe(false);
    } finally {
      runRegistry.unregister("chat-1");
    }
  });

  it("lets a new turn take a Session recovery failed, and its writes land", async () => {
    const fake = seedAgentSession();
    await startA();
    pauseA(fake);
    await recoverStuckAgentSessions();

    const b = submitSink({ message: u2, parentId: "a0" });
    await runTurn(b, [u0, a0, u2], [u0, a0, u2, reply("from B", "r2")]);

    expect(rowOf(fake, "agent_session", "chat-1")).toMatchObject({
      status: "succeeded",
      activeLeafId: "r2",
    });
  });
});
