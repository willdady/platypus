import { EventEmitter } from "node:events";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { LanguageModelV3StreamPart } from "@ai-sdk/provider";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";
import { DEFAULT_AGENT_MAX_STEPS } from "@platypus/schemas";

const { pool, listeners } = vi.hoisted(() => {
  const listeners: EventEmitter[] = [];
  const pool = {
    query: vi.fn((_text: string, [channel, payload]: string[]) => {
      for (const client of listeners) {
        client.emit("notification", { channel, payload });
      }
      return Promise.resolve({ rows: [] });
    }),
    connect: vi.fn(),
  };
  return { pool, listeners };
});
vi.mock("../index.ts", () => ({ db: { $client: pool } }));

const { startNotificationListener } =
  await import("../runs/notify-listener.ts");
await import("../runs/run-cancel.ts");
const { runRegistry } = await import("../runs/run-registry.ts");
const { createSubAgentDelegate } = await import("./sub-agent.ts");
const { TEST_USAGE_MODEL } = await import("../runs/run-plan.test-fixtures.ts");
const { resetMockDb } = await import("../test-utils.ts");

const USAGE = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 4, text: 4, reasoning: undefined },
};

const step = (
  parts: LanguageModelV3StreamPart[],
  unified: "stop" | "tool-calls" = "stop",
): LanguageModelV3StreamPart[] => [
  { type: "stream-start", warnings: [] },
  ...parts,
  { type: "finish", finishReason: { unified, raw: unified }, usage: USAGE },
];

const modelOf = (parts: LanguageModelV3StreamPart[]) =>
  new MockLanguageModelV3({
    doStream: () =>
      Promise.resolve({
        stream: simulateReadableStream({ chunks: parts }),
      }),
  });

const fakeClient = () =>
  Object.assign(new EventEmitter(), {
    query: vi.fn(() => Promise.resolve()),
    release: vi.fn(),
  });

beforeEach(() => {
  vi.clearAllMocks();
  listeners.length = 0;
  resetMockDb();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a delegated task stopped from another backend instance", () => {
  it("reports the user stop to the parent and returns normally", async () => {
    const client = fakeClient();
    pool.connect.mockResolvedValueOnce(client);
    startNotificationListener();
    await vi.waitFor(() =>
      expect(client.query).toHaveBeenCalledWith("LISTEN run_cancel"),
    );
    listeners.push(client);

    const entered = Promise.withResolvers<void>();
    const GATE_SCOPE = {
      orgId: "org-1",
      workspaceId: "ws-1",
      attended: false,
      toolSetIds: new Map<string, string>(),
      readOnlyHints: new Map<string, "read-only" | "writes">(),
    };
    const delegate = createSubAgentDelegate({
      id: "sa-1",
      name: "Child",
      loadSkills: () =>
        Promise.resolve({ skills: [], permittedSkillIds: [] as string[] }),
      hasSandboxToolSet: false,
      promptContext: {
        orgId: "org-1",
        workspace: { id: "ws-1" },
        user: { id: "u1", name: "Ada" },
      },
      plan: {
        model: modelOf(
          step(
            [
              { type: "text-start", id: "t1" },
              { type: "text-delta", id: "t1", delta: "Halfway." },
              { type: "text-end", id: "t1" },
              { type: "tool-input-start", id: "tc1", toolName: "work" },
              { type: "tool-input-end", id: "tc1" },
              {
                type: "tool-call",
                toolCallId: "tc1",
                toolName: "work",
                input: "{}",
              },
            ],
            "tool-calls",
          ),
        ),
        usageModel: TEST_USAGE_MODEL,
        maxSteps: DEFAULT_AGENT_MAX_STEPS,
      },
      loadTools: () =>
        Promise.resolve({
          tools: {
            work: {
              inputSchema: z.object({}),
              execute: (
                _args: unknown,
                options: { abortSignal?: AbortSignal },
              ) => {
                entered.resolve();
                return new Promise((_resolve, reject) => {
                  options.abortSignal?.addEventListener(
                    "abort",
                    () => reject(new Error("aborted")),
                    { once: true },
                  );
                });
              },
            },
          },
          readOnlyToolNames: new Set<string>(),
          gateScope: GATE_SCOPE,
        }),
    });

    const register = vi.spyOn(runRegistry, "register");
    const yielded: Array<{ stoppedByUser?: boolean; text?: string }> = [];
    const running = (async () => {
      for await (const value of delegate.run("Task", {})) yielded.push(value);
    })();
    await entered.promise;
    const runId = register.mock.calls.at(-1)?.[0];
    register.mockRestore();
    expect(runId).toBeDefined();

    await pool.query("SELECT pg_notify($1, $2)", [
      "run_cancel",
      JSON.stringify({ runId }),
    ]);
    await running;

    expect(yielded.at(-1)).toEqual({
      entries: [],
      text: "Halfway.",
      stoppedByUser: true,
    });
    expect(pool.query).toHaveBeenCalledWith("SELECT pg_notify($1, $2)", [
      "run_cancel",
      JSON.stringify({ runId }),
    ]);
  });
});
