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

vi.mock("../../services/agent-session-inbox-start.ts", () => ({
  startNextTurnFromInbox: vi.fn(),
}));

import {
  AgentSessionSink,
  type AgentSessionSinkParams,
} from "./agent-session-sink.ts";
import { ABORT_GRACE_MS } from "../run-lifecycle.ts";
import { RunRegistry } from "../run-registry.ts";
import {
  beginRun,
  gateTransactions,
  observeSink,
} from "./run-start-abort.test-fixtures.ts";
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

  it("tells its watcher nothing after the end", async () => {
    seedDb({
      workspace,
      agent: [{ id: "a1", workspaceId: "ws-1", organizationId: null }],
      agent_session: [{ id: "parent-1", workspaceId: "ws-1", agentId: "a1" }],
    });
    const heard: string[] = [];
    const sink = submitSink({
      message: instruction,
      parentId: null,
      newAgentSession: { agentId: "a1", parentAgentSessionId: "parent-1" },
      watcher: {
        onStarted: () => heard.push("started"),
        onProgress: () => heard.push("progress"),
        onEnded: () => heard.push("ended"),
      },
    });
    const progress = { runId: "chat-1", messages: [reply("late")], stats: {} };

    await sink.onStart({ runId: "chat-1", messages: [instruction] });
    await sink.onProgress(progress);
    await sink.onFinish({ ...progress, status: "cancelled" });
    await sink.onProgress(progress);

    expect(heard).toEqual(["started", "progress", "ended"]);
  });

  it("creates the Session bound to its parent with its task and reply, and offers it for a summary", async () => {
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
    expect(mockAfterTurn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ agentSessionId: "chat-1", contextWindow: 10 }),
    );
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
  beforeEach(() => {
    resetMockDb();
    mockAfterTurn.mockReset();
  });

  it("releases held resources once, and never summarises", async () => {
    const fake = seedAgentSession();
    const onRelease = vi.fn();
    const sink = submitSink({ onRelease });
    await sink.onStart({ runId: "chat-1", messages: [u0, a0, u1] });
    await sink.onResolved({
      runId: "chat-1",
      plan: { ...planWithAgent, contextWindow: 10 },
    });
    rowOf(fake, "agent_session", "chat-1")!.runClaim = "claim-b";

    await sink.onOutput({
      runId: "chat-1",
      messages: [u0, a0, u1, reply("from A")],
    });
    expect(onRelease).toHaveBeenCalledTimes(1);
    await sink.onFinish({
      runId: "chat-1",
      status: "succeeded",
      messages: [u0, a0, u1, reply("from A")],
      stats: {},
    });

    expect(onRelease).toHaveBeenCalledTimes(1);
    expect(mockAfterTurn).not.toHaveBeenCalled();
  });
});
