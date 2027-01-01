import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { LanguageModelV3StreamPart } from "@ai-sdk/provider";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { drizzle } from "drizzle-orm/pglite";
import { z } from "zod";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { CORE_BUILTIN_OWNER } from "../plugins/registry.ts";
import type { WorkspaceScope } from "../scope.ts";
import { makePluginContext, useTempDiskStorage } from "../test-utils.ts";
import { composeToolSet, registerToolSet } from "../tools/index.ts";
import type { RunSink } from "./types.ts";

const { holder, replies } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  replies: [] as LanguageModelV3StreamPart[][],
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("../services/provider.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/provider.ts")>()),
  openProvider: () => ({
    languageModel: () =>
      new MockLanguageModelV3({
        doStream: () =>
          Promise.resolve({
            stream: convertArrayToReadableStream(replies.shift() ?? []),
          }),
      }),
  }),
}));

useTempDiskStorage();

const TOOL_SET = "test.run-handle-reuse";
const calls = new Map<string, PromiseWithResolvers<string>>();

registerToolSet(
  TOOL_SET,
  composeToolSet({
    id: TOOL_SET,
    pluginName: CORE_BUILTIN_OWNER,
    isCore: true,
    plugin: makePluginContext(),
    contribution: {
      name: "Run handle reuse test",
      category: "Test",
      description: "A Tool that ignores a stop",
      tools: {
        stubbornWork: {
          inputSchema: z.object({ name: z.string() }),
          execute: (input) => {
            const call = Promise.withResolvers<string>();
            calls.set((input as { name: string }).name, call);
            return call.promise;
          },
        },
      },
    },
  }),
);

const { agentRunner } = await import("./agent-runner.ts");
const { runRegistry } = await import("./run-registry.ts");

const STEP_TIMEOUT_MS = 1_000;
const SESSION = "session-1";

const finish = (unified: "stop" | "tool-calls"): LanguageModelV3StreamPart => ({
  type: "finish",
  finishReason: { unified, raw: unified },
  usage: {
    inputTokens: {
      total: 1,
      noCache: 1,
      cacheRead: undefined,
      cacheWrite: undefined,
    },
    outputTokens: { total: 1, text: 1, reasoning: undefined },
  },
});

const toolCalls = (...names: string[]): LanguageModelV3StreamPart[] => [
  { type: "stream-start", warnings: [] },
  ...names.map((name) => ({
    type: "tool-call" as const,
    toolCallId: name,
    toolName: "stubbornWork",
    input: JSON.stringify({ name }),
  })),
  finish("tool-calls"),
];

const text = (delta: string): LanguageModelV3StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta },
  { type: "text-end", id: "t" },
  finish("stop"),
];

const scope: WorkspaceScope = {
  orgId: "org-1",
  workspaceId: "ws-1",
  isWorkspaceOwner: true,
  principal: { kind: "user", userId: "owner-1", name: "Olive" },
};

const startTurn = async (turnId: string) => {
  const ended = vi.fn<RunSink["onFinish"]>(() => Promise.resolve());
  await agentRunner.stream({
    scope,
    input: {
      runId: SESSION,
      turnId,
      request: { agentId: "agent-1" },
      messages: [
        { id: turnId, role: "user", parts: [{ type: "text", text: "Go" }] },
      ],
      includeMemories: false,
    },
    sink: {
      onStart: () => Promise.resolve(),
      onResolved: () => Promise.resolve(),
      onProgress: () => Promise.resolve(),
      onFinish: ended,
    },
    options: {
      origin: "http://localhost:4000",
      frontendUrl: "http://localhost:3000",
      timeouts: { perStepTimeoutMs: STEP_TIMEOUT_MS },
    },
  });
  return ended;
};

const toolStarted = (name: string) =>
  vi.waitFor(() => expect(calls.has(name)).toBe(true));

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('owner-1', 'Olive', 'olive@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'owner-1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p1', 'org-1', 'Provider', 'OpenAI', 'key', '[{"id":"m","passthroughFileTypes":[]}]'::jsonb, 'm');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-1', 'ws-1', 'provider', 'p1');
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "tool_set_ids", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p1', 'Agent', 'Helps', 'm', '["${TOOL_SET}"]'::jsonb, 0);
  `);
}, 60_000);

afterEach(async () => {
  runRegistry.cancel(SESSION);
  for (const call of calls.values()) call.resolve("done");
  await runRegistry.whenIdle(6_000);
});

afterAll(() => pg.close());

it("does not time out a Turn's Tool call when a stopped Turn's Tool call returns late", async () => {
  replies.push(toolCalls("old"), toolCalls("short", "long"), text("Done."));

  const firstEnded = await startTurn("turn-1");
  await toolStarted("old");
  runRegistry.cancel(SESSION);
  await vi.waitFor(() => expect(firstEnded).toHaveBeenCalled(), 6_000);
  await runRegistry.whenIdle(6_000);

  const secondEnded = await startTurn("turn-2");
  await toolStarted("long");
  calls.get("old")!.resolve("late");
  await new Promise((resolve) => setImmediate(resolve));
  calls.get("short")!.resolve("done");
  await new Promise((resolve) => setTimeout(resolve, STEP_TIMEOUT_MS * 1.5));
  calls.get("long")!.resolve("done");

  await vi.waitFor(() => expect(secondEnded).toHaveBeenCalled(), 6_000);
  expect(secondEnded.mock.calls[0]?.[0]).toMatchObject({
    status: "succeeded",
    error: undefined,
  });
}, 30_000);
