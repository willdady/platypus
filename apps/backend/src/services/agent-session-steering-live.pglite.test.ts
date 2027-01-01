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
import type {
  LanguageModelV3CallOptions,
  LanguageModelV3StreamPart,
} from "@ai-sdk/provider";
import { APICallError, type FileUIPart } from "ai";
import sharp from "sharp";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { z } from "zod";
import { registerToolGate } from "../tool-gates/index.ts";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import {
  makePluginContext,
  mockSession,
  useTempDiskStorage,
} from "../test-utils.ts";
import { mockLogger } from "../test-setup.ts";
import { composeToolSet, registerToolSet } from "../tools/index.ts";
import { CORE_BUILTIN_OWNER } from "../plugins/registry.ts";
import {
  decodeImageBytes,
  MAX_MODEL_IMAGE_LONG_EDGE,
} from "./image-reduction.ts";
import { oversizedJpeg } from "./image.test-fixtures.ts";

const HOLD_TOOL_SET = "test.steering-hold-2595";
const approvalGate = { ask: false };

registerToolGate({
  id: "test.steering-approval-2595",
  name: "Steering approval test",
  timeoutMs: 1_000,
  evaluate: () =>
    approvalGate.ask
      ? ({ verdict: "ask", reason: "Risky." } as const)
      : ({ verdict: "allow" } as const),
});
const holdTool = {
  started: null as (() => void) | null,
  release: null as Promise<void> | null,
  released: null as (() => void) | null,
  aborted: false,
  completed: false,
};

registerToolSet(
  HOLD_TOOL_SET,
  composeToolSet({
    id: HOLD_TOOL_SET,
    pluginName: CORE_BUILTIN_OWNER,
    isCore: true,
    plugin: makePluginContext(),
    contribution: {
      name: "Steering hold test",
      category: "Test",
      description: "A Tool that waits until the test releases it",
      tools: {
        holdWork: {
          inputSchema: z.object({}),
          execute: async (_input, options) => {
            holdTool.started?.();
            const abort = new Promise<void>((resolve) => {
              const signal = (
                options as { abortSignal?: AbortSignal } | undefined
              )?.abortSignal;
              if (signal?.aborted) resolve();
              signal?.addEventListener("abort", () => resolve(), {
                once: true,
              });
            });
            await Promise.race([holdTool.release ?? Promise.resolve(), abort]);
            if (
              (options as { abortSignal?: AbortSignal } | undefined)
                ?.abortSignal?.aborted
            ) {
              holdTool.aborted = true;
              return "aborted";
            }
            holdTool.completed = true;
            return "tool finished";
          },
        },
      },
    },
  }),
);

const { holder, providerState } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  providerState: {
    prompts: [] as LanguageModelV3CallOptions["prompt"][],
    doStream: null as
      | ((options: LanguageModelV3CallOptions) => Promise<{
          stream: ReadableStream<LanguageModelV3StreamPart>;
        }>)
      | null,
  },
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

const USAGE = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 4, text: 4, reasoning: undefined },
};

const streamChunks = (
  text: string,
  id: string,
): LanguageModelV3StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id },
  { type: "text-delta", id, delta: text.slice(0, 5) },
  { type: "text-delta", id, delta: text.slice(5) },
  { type: "text-end", id },
  {
    type: "finish",
    finishReason: { unified: "stop", raw: "stop" },
    usage: USAGE,
  },
];

const toolCallChunks = (
  toolName: string,
  toolCallId: string,
): LanguageModelV3StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "tool-input-start", id: toolCallId, toolName },
  { type: "tool-input-end", id: toolCallId },
  { type: "tool-call", toolCallId, toolName, input: "{}" },
  {
    type: "finish",
    finishReason: { unified: "tool-calls", raw: "tool_calls" },
    usage: USAGE,
  },
];

const textReply = (text: string, id: string) =>
  Promise.resolve({
    stream: convertArrayToReadableStream(streamChunks(text, id)),
  });

const heldReply = (
  text: string,
  id: string,
  release: Promise<void>,
  signal: AbortSignal | undefined,
) =>
  Promise.resolve({
    stream: new ReadableStream<LanguageModelV3StreamPart>({
      async start(controller) {
        if (signal?.aborted) {
          controller.error(signal.reason);
          return;
        }
        const chunks = streamChunks(text, id);
        chunks.slice(0, 3).forEach((chunk) => controller.enqueue(chunk));
        const aborted = new Promise<void>((resolve) => {
          signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        await Promise.race([release, aborted]);
        if (signal?.aborted) {
          controller.error(signal.reason);
          return;
        }
        chunks.slice(3).forEach((chunk) => controller.enqueue(chunk));
        controller.close();
      },
    }),
  });

vi.mock("../services/provider.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/provider.ts")>()),
  openProvider: () => ({
    languageModel: () =>
      new MockLanguageModelV3({
        doStream: (options) => {
          providerState.prompts.push(options.prompt);
          if (!providerState.doStream) {
            return textReply(
              `Reply ${providerState.prompts.length} complete.`,
              `t${providerState.prompts.length}`,
            );
          }
          return providerState.doStream(options);
        },
        doGenerate: () => Promise.reject(new Error("no generation in tests")),
      }),
  }),
}));

useTempDiskStorage();

const { startTurn } = await import("./turn-start.ts");
const { createInboxEntry, listWaitingInboxEntries } =
  await import("./agent-session-inbox.ts");
const { createInboxSteering } = await import("./agent-session-steering.ts");
const { loadActivePath } = await import("./agent-session-messages.ts");
const { runRegistry } = await import("../runs/run-registry.ts");
const { deleteUnreferencedStoredFileKeys } =
  await import("./agent-session-inbox-files.ts");
const { getStorage } = await import("../storage/index.ts");
const { default: app } = await import("../server.ts");
const { agentRunner } = await import("../runs/agent-runner.ts");
const { driveAgentSession } = await import("../runs/drive.ts");
const { startRun } = await import("../runs/run-lifecycle.ts");
const { AgentSessionSink } =
  await import("../runs/sinks/agent-session-sink.ts");

const ORG = "org-1";
const WORKSPACE = "ws-1";
const OWNER = "owner-1";
const AGENT = "agent-1";
const SESSION = "session-1";
const BASE = `/organizations/${ORG}/workspaces/${WORKSPACE}/sessions`;

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('${OWNER}', 'Olive', 'olive@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('${ORG}', 'Acme');
    INSERT INTO "organization_member" ("id", "organization_id", "user_id", "role")
      VALUES ('m-owner', '${ORG}', '${OWNER}', 'member');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('${WORKSPACE}', '${ORG}', '${OWNER}', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p1', '${ORG}', 'Provider', 'OpenAI', 'key', '[{"id":"m","passthroughFileTypes":["image/*"]}]'::jsonb, 'm');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p1' || '-' || '${WORKSPACE}', '${WORKSPACE}', 'provider', 'p1');
    INSERT INTO "agent"
      ("id", "workspace_id", "provider_id", "name", "description", "model_id", "avatar_color")
      VALUES ('${AGENT}', '${WORKSPACE}', 'p1', 'Agent', 'Helps', 'm', 0);
    INSERT INTO "trigger" ("id", "workspace_id", "agent_id", "type", "name", "instruction", "config")
      VALUES ('tr-2595', '${WORKSPACE}', '${AGENT}', 'cron', 'Digest', 'Go', '{}');
  `);
}, 60_000);

afterAll(() => pg.close());

beforeEach(async () => {
  vi.clearAllMocks();
  providerState.prompts = [];
  providerState.doStream = null;
  approvalGate.ask = false;
  holdTool.started = null;
  holdTool.release = null;
  holdTool.released = null;
  holdTool.aborted = false;
  holdTool.completed = false;
  mockSession({
    id: OWNER,
    name: "Olive",
    email: "olive@example.com",
    role: "user",
  });
  await pg.exec(`
    DELETE FROM "agent_session";
    DELETE FROM "trigger_run";
    UPDATE "agent" SET "max_steps" = null, "tool_set_ids" = '[]'::jsonb
  `);
});

afterEach(async () => {
  if (holdTool.released) holdTool.released();
  for (const { runId } of runRegistry.heldRuns()) runRegistry.cancel(runId);
  await runRegistry.whenIdle(2_000);
});

const seedSession = async () => {
  await pg.query(
    `INSERT INTO "agent_session"
       ("id", "workspace_id", "agent_id", "status", "run_heartbeat_at")
     VALUES ($1, $2, $3, 'succeeded', now())`,
    [SESSION, WORKSPACE, AGENT],
  );
};

const ownerScope = () => ({
  principal: { kind: "user" as const, userId: OWNER, name: "Olive" },
  orgId: ORG,
  workspaceId: WORKSPACE,
  isWorkspaceOwner: true,
});

const writeScope = () => ({
  orgId: ORG,
  workspaceId: WORKSPACE,
  agentSessionId: SESSION,
  agentId: AGENT,
});

const inboxStates = async () =>
  (
    await pg.query<{ id: string; state: string; taken_by: string | null }>(
      `SELECT "id", "state", "taken_by" FROM "agent_session_inbox"
       WHERE "agent_session_id" = $1 ORDER BY "position"`,
      [SESSION],
    )
  ).rows;

const sessionStatus = async () =>
  (
    await pg.query<{ status: string }>(
      `SELECT "status" FROM "agent_session" WHERE "id" = $1`,
      [SESSION],
    )
  ).rows[0]?.status;

const activeMessages = async () => {
  const session = await pg.query<{ active_leaf_id: string | null }>(
    `SELECT "active_leaf_id" FROM "agent_session" WHERE "id" = $1`,
    [SESSION],
  );
  const { messages } = await loadActivePath(
    SESSION,
    session.rows[0]?.active_leaf_id ?? null,
  );
  return messages;
};

const startLiveTurn = async (
  options: {
    id?: string;
    text?: string;
    parentId?: string | null;
    files?: FileUIPart[];
  } = {},
) => {
  const response = await startTurn({
    scope: ownerScope(),
    agentSessionId: SESSION,
    request: {
      trigger: "submit",
      agentId: AGENT,
      message: {
        id: options.id ?? "u-live",
        role: "user",
        parts: [
          { type: "text", text: options.text ?? "hello" },
          ...(options.files ?? []),
        ],
      },
      parentId: options.parentId ?? null,
    },
    includeMemories: true,
    origin: "http://backend",
    caller: "owner",
  });
  return response;
};

const steerEntry = (id: string, text: string, extraParts: unknown[] = []) =>
  createInboxEntry(writeScope(), {
    id,
    parts: [{ type: "text", text }, ...extraParts],
    delivery: "steer",
  });

const textOfUserMessage = (message: { content: unknown }) => {
  if (typeof message.content === "string") return message.content;
  if (!Array.isArray(message.content)) return "";
  return message.content
    .filter(
      (part): part is { type: "text"; text: string } =>
        typeof part === "object" &&
        part !== null &&
        (part as { type?: unknown }).type === "text",
    )
    .map((part) => part.text)
    .join("");
};

const promptOf = (index: number) => providerState.prompts[index] ?? [];
const conversationOf = (index: number) =>
  promptOf(index).filter((message) => message.role !== "system");
const rolesOf = (index: number) =>
  conversationOf(index).map((message) => message.role);
const userTextsOf = (index: number) =>
  promptOf(index)
    .filter((message) => message.role === "user")
    .map(textOfUserMessage);

const storedPartsText = async () => {
  const messages = await pg.query<{ parts: string }>(
    `SELECT "parts"::text AS "parts" FROM "agent_session_message"
     WHERE "agent_session_id" = $1`,
    [SESSION],
  );
  const inbox = await pg.query<{ parts: string }>(
    `SELECT "parts"::text AS "parts" FROM "agent_session_inbox"
     WHERE "agent_session_id" = $1`,
    [SESSION],
  );
  return [...messages.rows, ...inbox.rows].map((row) => row.parts);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object";

const sseChunksOf = (body: string): Array<Record<string, unknown>> =>
  body
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .flatMap((line) => {
      const payload = line.slice("data: ".length).trim();
      if (payload === "[DONE]") return [];
      try {
        const parsed: unknown = JSON.parse(payload);
        return isRecord(parsed) ? [parsed] : [];
      } catch {
        return [];
      }
    });

const toolOutputText = (output: unknown): string => {
  if (typeof output === "string") return output;
  if (
    typeof output === "object" &&
    output !== null &&
    "value" in output &&
    typeof (output as { value?: unknown }).value === "string"
  ) {
    return (output as { value: string }).value;
  }
  return JSON.stringify(output);
};

const promptShape = (prompt: LanguageModelV3CallOptions["prompt"]) =>
  prompt.map((message) => {
    if (message.role === "system") {
      return { role: "system", content: message.content };
    }
    if (message.role === "user") {
      if (typeof message.content === "string") {
        return { role: "user", content: [message.content] };
      }
      return {
        role: "user",
        content: message.content.map((part) =>
          part.type === "text" ? part.text : `file:${part.mediaType}`,
        ),
      };
    }
    if (message.role === "assistant") {
      if (typeof message.content === "string") {
        return { role: "assistant", content: message.content };
      }
      return {
        role: "assistant",
        content: message.content.map((part) =>
          part.type === "text"
            ? `text:${part.text}`
            : part.type === "tool-call"
              ? `tool-call:${part.toolName}`
              : part.type,
        ),
      };
    }
    return {
      role: message.role,
      content:
        typeof message.content === "string"
          ? message.content
          : message.content.map((part) =>
              part.type === "tool-result"
                ? `tool-result:${part.toolName}:${toolOutputText(part.output)}`
                : part.type,
            ),
    };
  });

describe("steering a running reply with the real AgentRunner", () => {
  it("joins a reply that is still writing its final answer for another step", async () => {
    await seedSession();
    let releaseReply!: () => void;
    const replyGate = new Promise<void>((resolve) => {
      releaseReply = resolve;
    });
    providerState.doStream = (options) =>
      providerState.prompts.length === 1
        ? heldReply("First answer.", "t1", replyGate, options.abortSignal)
        : textReply("Second answer.", "t2");

    await startLiveTurn();
    await vi.waitFor(() => expect(providerState.prompts).toHaveLength(1));

    await steerEntry("entry-1", "Use Paris, Texas.");
    expect(await inboxStates()).toEqual([
      { id: "entry-1", state: "waiting", taken_by: null },
    ]);

    releaseReply();
    await vi.waitFor(
      async () => {
        expect(providerState.prompts).toHaveLength(2);
        const rows = await inboxStates();
        expect(rows.map(({ id, state }) => ({ id, state }))).toEqual([
          { id: "entry-1", state: "delivered" },
        ]);
        expect(rows[0]?.taken_by).not.toBeNull();
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );

    expect(rolesOf(1)).toEqual(["user", "assistant", "user"]);
    expect(userTextsOf(1)).toEqual(["hello", "Use Paris, Texas."]);

    const messages = await activeMessages();
    expect(messages.map(({ role }) => role)).toEqual(["user", "assistant"]);
    const reply = messages[1];
    const steeringIndex = reply.parts.findIndex(
      (part) => part.type === "steering-message" && part.id === "entry-1",
    );
    expect(steeringIndex).toBeGreaterThan(-1);
    expect(reply.parts[steeringIndex]).toMatchObject({
      type: "steering-message",
      id: "entry-1",
      parts: [{ type: "text", text: "Use Paris, Texas." }],
    });

    const next = await startLiveTurn({
      id: "u-next",
      text: "next question",
      parentId: reply.id,
    });
    await vi.waitFor(() => expect(providerState.prompts).toHaveLength(3), {
      timeout: 10_000,
    });
    expect(rolesOf(2)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
    ]);
    expect(userTextsOf(2)).toEqual([
      "hello",
      "Use Paris, Texas.",
      "next question",
    ]);
    await next.body?.cancel();
    await vi.waitFor(async () =>
      expect(await sessionStatus()).toBe("succeeded"),
    );
  });

  it("takes a steer entry whose taken_by came from a dead run", async () => {
    await seedSession();
    let releaseReply!: () => void;
    const replyGate = new Promise<void>((resolve) => {
      releaseReply = resolve;
    });
    providerState.doStream = (options) =>
      providerState.prompts.length === 1
        ? heldReply("First answer.", "t1", replyGate, options.abortSignal)
        : textReply("Second answer.", "t2");

    await startLiveTurn();
    await vi.waitFor(() => expect(providerState.prompts).toHaveLength(1));
    await steerEntry("entry-stale", "after the crash");
    await pg.query(
      `UPDATE "agent_session_inbox"
       SET "taken_by" = 'dead-run-claim'
       WHERE "agent_session_id" = $1 AND "id" = 'entry-stale'`,
      [SESSION],
    );
    releaseReply();

    await vi.waitFor(
      async () => {
        expect(providerState.prompts).toHaveLength(2);
        expect((await inboxStates())[0]?.state).toBe("delivered");
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    expect(userTextsOf(1)).toEqual(["hello", "after the crash"]);
  });

  it("joins several messages in the order they were sent", async () => {
    await seedSession();
    let releaseReply!: () => void;
    const replyGate = new Promise<void>((resolve) => {
      releaseReply = resolve;
    });
    providerState.doStream = (options) =>
      providerState.prompts.length === 1
        ? heldReply("Working.", "t1", replyGate, options.abortSignal)
        : textReply("Done.", "t2");

    await startLiveTurn();
    await vi.waitFor(() => expect(providerState.prompts).toHaveLength(1));
    await steerEntry("entry-1", "first correction");
    await steerEntry("entry-2", "second correction");
    await steerEntry("entry-3", "third correction");
    releaseReply();

    await vi.waitFor(
      async () => {
        expect(providerState.prompts).toHaveLength(2);
        expect((await inboxStates()).map(({ state }) => state)).toEqual([
          "delivered",
          "delivered",
          "delivered",
        ]);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    expect(userTextsOf(1)).toEqual([
      "hello",
      "first correction",
      "second correction",
      "third correction",
    ]);
    const reply = (await activeMessages())[1];
    expect(
      reply.parts
        .filter((part) => part.type === "steering-message")
        .map((part) => part.id),
    ).toEqual(["entry-1", "entry-2", "entry-3"]);
  });

  it("adds a message sent while a Tool runs after that Tool's result and does not interrupt it", async () => {
    await seedSession();
    await pg.exec(`
      UPDATE "agent"
      SET "tool_set_ids" = '["${HOLD_TOOL_SET}"]'::jsonb
      WHERE "id" = '${AGENT}'
    `);
    let started!: () => void;
    const toolStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    holdTool.started = started;
    holdTool.release = new Promise<void>((resolve) => {
      holdTool.released = resolve;
    });

    providerState.doStream = () => {
      if (providerState.prompts.length === 1) {
        return Promise.resolve({
          stream: convertArrayToReadableStream(
            toolCallChunks("holdWork", "tc1"),
          ),
        });
      }
      return textReply("After tool.", "t2");
    };

    await startLiveTurn();
    await toolStarted;

    await steerEntry("entry-1", "after the tool result");
    expect(await inboxStates()).toEqual([
      { id: "entry-1", state: "waiting", taken_by: null },
    ]);
    holdTool.released?.();

    await vi.waitFor(
      async () => {
        expect(providerState.prompts).toHaveLength(2);
        expect((await inboxStates())[0]?.state).toBe("delivered");
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );

    expect(holdTool.completed).toBe(true);
    expect(holdTool.aborted).toBe(false);
    expect(rolesOf(1)).toEqual(["user", "assistant", "tool", "user"]);
    const steering = promptOf(1).at(-1);
    expect(steering?.role).toBe("user");
    expect(textOfUserMessage(steering!)).toBe("after the tool result");
    const toolMessage = promptOf(1).find((message) => message.role === "tool");
    expect(JSON.stringify(toolMessage)).toContain("tool finished");

    const reply = (await activeMessages())[1];
    const partTypes = reply.parts.map((part) => String(part.type));
    expect(partTypes).toContain("tool-holdWork");
    expect(partTypes).toContain("steering-message");
    expect(partTypes.indexOf("tool-holdWork")).toBeLessThan(
      partTypes.indexOf("steering-message"),
    );
  });

  it("returns a message that was not yet read when Stop happens during a Tool call", async () => {
    await seedSession();
    await pg.exec(`
      UPDATE "agent"
      SET "tool_set_ids" = '["${HOLD_TOOL_SET}"]'::jsonb
      WHERE "id" = '${AGENT}'
    `);
    let started!: () => void;
    const toolStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    holdTool.started = started;
    holdTool.release = new Promise<void>((resolve) => {
      holdTool.released = resolve;
    });
    providerState.doStream = () =>
      Promise.resolve({
        stream: convertArrayToReadableStream(toolCallChunks("holdWork", "tc1")),
      });

    await startLiveTurn();
    await toolStarted;
    await steerEntry("entry-1", "not read yet");

    const stop = await app.request(`${BASE}/${SESSION}/cancel`, {
      method: "POST",
    });
    expect(stop.status).toBe(200);
    const body = (await stop.json()) as {
      message: string;
      returned: Array<{ id: string; parts: unknown[] }>;
    };
    expect(body.message).toBe("Cancellation requested");
    expect(body.returned.map(({ id }) => id)).toEqual(["entry-1"]);
    expect(body.returned[0]?.parts).toEqual([
      { type: "text", text: "not read yet" },
    ]);

    holdTool.released?.();
    await vi.waitFor(async () => {
      expect(await inboxStates()).toEqual([
        { id: "entry-1", state: "removed", taken_by: null },
      ]);
      const status = await sessionStatus();
      expect(
        status === "cancelled" || status === "succeeded" || status === "failed",
      ).toBe(true);
    });
    await runRegistry.whenIdle(2_000);

    expect(providerState.prompts).toHaveLength(1);
    const messages = await activeMessages();
    expect(
      messages.some((message) =>
        message.parts.some(
          (part) => part.type === "steering-message" && part.id === "entry-1",
        ),
      ),
    ).toBe(false);
    expect(await listWaitingInboxEntries(SESSION)).toEqual([]);
  });

  it("leaves a message out of the reply when Stop returned it before the reply that read it was saved", async () => {
    await seedSession();
    await pg.exec(`
      UPDATE "agent"
      SET "tool_set_ids" = '["${HOLD_TOOL_SET}"]'::jsonb
      WHERE "id" = '${AGENT}'
    `);
    const toolStarted = new Promise<void>((resolve) => {
      holdTool.started = resolve;
    });
    holdTool.release = new Promise<void>((resolve) => {
      holdTool.released = resolve;
    });
    let returned: string[] | undefined;
    providerState.doStream = async (options) => {
      if (providerState.prompts.length === 1) {
        return {
          stream: convertArrayToReadableStream(
            toolCallChunks("holdWork", "tc1"),
          ),
        };
      }
      // why: a Stop served by another instance only notifies this one, so the reply carries on for a moment
      const cancel = vi.spyOn(runRegistry, "cancel").mockReturnValue(false);
      const cancelPending = vi
        .spyOn(runRegistry, "cancelPending")
        .mockReturnValue(false);
      const stop = await app.request(`${BASE}/${SESSION}/cancel`, {
        method: "POST",
      });
      const body = (await stop.json()) as { returned: Array<{ id: string }> };
      cancel.mockRestore();
      cancelPending.mockRestore();
      returned = body.returned.map(({ id }) => id);
      return heldReply(
        "Reply text",
        "t2",
        new Promise(() => {}),
        options.abortSignal,
      );
    };

    await startLiveTurn();
    await toolStarted;
    await steerEntry("entry-1", "steer me");
    holdTool.released?.();
    await vi.waitFor(() => expect(returned).toBeDefined());
    // why: the time a NOTIFY takes to arrive, in which the reply starts to write
    await new Promise((resolve) => setTimeout(resolve, 100));
    runRegistry.cancel(SESSION);
    await runRegistry.whenIdle(3_000);

    expect(JSON.stringify(await activeMessages())).toContain('"text":"Reply"');

    expect(returned).toEqual(["entry-1"]);
    expect(await inboxStates()).toMatchObject([
      { id: "entry-1", state: "removed" },
    ]);
    expect(
      (await activeMessages()).flatMap(({ parts }) =>
        parts.map(({ type }) => type),
      ),
    ).not.toContain("steering-message");
  });

  it("starts the next Turn once for a message read at the last allowed step", async () => {
    await seedSession();
    await pg.exec(`UPDATE "agent" SET "max_steps" = 1 WHERE "id" = '${AGENT}'`);
    let releaseReply!: () => void;
    const replyGate = new Promise<void>((resolve) => {
      releaseReply = resolve;
    });
    providerState.doStream = (options) =>
      providerState.prompts.length === 1
        ? heldReply("Final first turn.", "t1", replyGate, options.abortSignal)
        : textReply("Second turn.", "t2");

    await startLiveTurn();
    await vi.waitFor(() => expect(providerState.prompts).toHaveLength(1));
    await steerEntry("entry-1", "too late for this reply");
    releaseReply();

    await vi.waitFor(
      async () => {
        expect(providerState.prompts).toHaveLength(2);
        expect(await inboxStates()).toEqual([
          { id: "entry-1", state: "delivered", taken_by: null },
        ]);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );

    expect(rolesOf(1).slice(0, 3)).toEqual(["user", "assistant", "user"]);
    expect(userTextsOf(1).slice(0, 2)).toEqual([
      "hello",
      "too late for this reply",
    ]);
    const messages = await activeMessages();
    expect(messages.map(({ role }) => role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
    ]);
    expect(
      messages[1]?.parts.some((part) => part.type === "steering-message"),
    ).toBe(false);
    expect(await inboxStates()).toHaveLength(1);
  });

  it("downscales an oversized image on the turn it is attached and stores the original", async () => {
    await seedSession();
    providerState.doStream = () => textReply("Nice photo.", "t1");
    const photo = await oversizedJpeg();

    const response = await startLiveTurn({
      files: [
        {
          type: "file",
          mediaType: "image/jpeg",
          filename: "photo.jpg",
          url: `data:image/jpeg;base64,${photo.toString("base64")}`,
        },
      ],
    });
    await response.text();
    await vi.waitFor(async () =>
      expect(await sessionStatus()).toBe("succeeded"),
    );

    const sent = promptOf(0)
      .flatMap((message) => (message.role === "user" ? message.content : []))
      .find((part) => part.type === "file");
    const { width } = await sharp(
      decodeImageBytes(sent?.data) ?? undefined,
    ).metadata();
    expect(width).toBe(MAX_MODEL_IMAGE_LONG_EDGE);

    const [message] = await activeMessages();
    const file = message.parts.find((part) => part.type === "file");
    const key = String(file?.url).slice("storage://".length);
    expect((await getStorage().get(key))?.data.equals(photo)).toBe(true);
  });

  it("sends a steering message with an image and a text file and stores only storage references", async () => {
    await seedSession();
    let releaseReply!: () => void;
    const replyGate = new Promise<void>((resolve) => {
      releaseReply = resolve;
    });
    providerState.doStream = (options) =>
      providerState.prompts.length === 1
        ? heldReply("First.", "t1", replyGate, options.abortSignal)
        : textReply("After files.", "t2");

    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
    const textFile = Buffer.from("hello from the file", "utf8").toString(
      "base64",
    );

    const response = await startLiveTurn();
    const liveText = response.text();
    await vi.waitFor(() => expect(providerState.prompts).toHaveLength(1));
    await steerEntry("entry-files", "look at these", [
      {
        type: "file",
        mediaType: "image/png",
        filename: "pixel.png",
        url: `data:image/png;base64,${png}`,
      },
      {
        type: "file",
        mediaType: "text/plain",
        filename: "note.txt",
        url: `data:text/plain;base64,${textFile}`,
      },
    ]);
    releaseReply();

    await vi.waitFor(
      async () => {
        expect(providerState.prompts).toHaveLength(2);
        expect((await inboxStates())[0]?.state).toBe("delivered");
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );

    const liveChunks = sseChunksOf(await liveText);
    const liveSteering = liveChunks.find(
      (chunk) =>
        chunk.type === "steering-message" && chunk.id === "entry-files",
    );
    const liveParts = (liveSteering?.parts ?? []) as Array<
      Record<string, unknown>
    >;
    expect(liveParts).toHaveLength(3);
    expect(liveParts[0]).toEqual({ type: "text", text: "look at these" });
    expect(liveParts[1]).toMatchObject({
      type: "file",
      mediaType: "image/png",
      filename: "pixel.png",
    });
    expect(liveParts[2]).toMatchObject({
      type: "file",
      mediaType: "text/plain",
      filename: "note.txt",
    });
    const liveSerialised = JSON.stringify(liveParts);
    expect(liveSerialised).not.toContain("data:");
    expect(liveSerialised).not.toContain("storage://");
    expect(String(liveParts[1]?.url)).toMatch(
      /^http:\/\/localhost:4001\/files\//,
    );
    expect(String(liveParts[2]?.url)).toMatch(
      /^http:\/\/localhost:4001\/files\//,
    );

    const steeringUser = promptOf(1).at(-1);
    expect(steeringUser?.role).toBe("user");
    const content =
      steeringUser?.role === "user" && Array.isArray(steeringUser.content)
        ? steeringUser.content
        : [];
    expect(content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "file", mediaType: "image/png" }),
      ]),
    );
    expect(JSON.stringify(content)).toContain("hello from the file");

    expect(await storedPartsText()).not.toEqual(
      expect.arrayContaining([expect.stringContaining("data:")]),
    );
    for (const parts of await storedPartsText()) {
      expect(parts).not.toContain("data:");
    }

    const reply = (await activeMessages())[1];
    const steeringPart = reply.parts.find(
      (part) => part.type === "steering-message" && part.id === "entry-files",
    );
    expect(steeringPart).toMatchObject({
      type: "steering-message",
      id: "entry-files",
    });
    if (steeringPart?.type !== "steering-message") {
      throw new Error("Expected the saved steering part");
    }
    const storedParts = steeringPart.parts as Array<Record<string, unknown>>;
    expect(storedParts).toHaveLength(3);
    expect(storedParts[0]).toEqual({ type: "text", text: "look at these" });
    expect(storedParts[1]).toMatchObject({
      type: "file",
      mediaType: "image/png",
      filename: "pixel.png",
    });
    expect(storedParts[2]).toMatchObject({
      type: "file",
      mediaType: "text/plain",
      filename: "note.txt",
    });
    expect(String(storedParts[1]?.url)).toMatch(/^storage:\/\//);
    expect(String(storedParts[2]?.url)).toMatch(/^storage:\/\//);
    const imageKey = String(storedParts[1]?.url).slice("storage://".length);
    const noteKey = String(storedParts[2]?.url).slice("storage://".length);
    expect(imageKey).not.toBe(noteKey);

    const reloaded = await app.request(`${BASE}/${SESSION}`);
    expect(reloaded.status).toBe(200);
    const reloadedBody = (await reloaded.json()) as {
      messages: Array<{
        role: string;
        parts: Array<Record<string, unknown>>;
      }>;
    };
    const reloadedReply = reloadedBody.messages.at(-1);
    const reloadedSteering = reloadedReply?.parts.find(
      (part) => part.type === "steering-message" && part.id === "entry-files",
    );
    const reloadedParts = (reloadedSteering?.parts ?? []) as Array<
      Record<string, unknown>
    >;
    expect(reloadedParts[1]).toMatchObject({
      type: "file",
      mediaType: "image/png",
      filename: "pixel.png",
    });
    expect(reloadedParts[2]).toMatchObject({
      type: "file",
      mediaType: "text/plain",
      filename: "note.txt",
    });
    expect(String(reloadedParts[1]?.url)).toMatch(
      /^http:\/\/localhost:4001\/files\//,
    );
    expect(String(reloadedParts[2]?.url)).toMatch(
      /^http:\/\/localhost:4001\/files\//,
    );
    expect(JSON.stringify(reloadedParts)).not.toContain("storage://");

    await pg.query(
      `DELETE FROM "agent_session_inbox" WHERE "agent_session_id" = $1`,
      [SESSION],
    );
    await deleteUnreferencedStoredFileKeys({
      scope: writeScope(),
      keys: [imageKey, noteKey],
    });
    expect(await getStorage().get(imageKey)).not.toBeNull();
    expect(await getStorage().get(noteKey)).not.toBeNull();

    const next = await startLiveTurn({
      id: "u-next",
      text: "next",
      parentId: reply.id,
    });
    await vi.waitFor(() => expect(providerState.prompts).toHaveLength(3), {
      timeout: 10_000,
    });
    const nextPrompt = conversationOf(2);
    expect(rolesOf(2)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
    ]);
    const carriedUser = nextPrompt[2];
    expect(carriedUser.role).toBe("user");
    const carriedContent =
      carriedUser.role === "user" && Array.isArray(carriedUser.content)
        ? carriedUser.content
        : [];
    expect(carriedContent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "file", mediaType: "image/png" }),
      ]),
    );
    expect(JSON.stringify(carriedContent)).toContain("hello from the file");
    await next.body?.cancel();
    await vi.waitFor(async () =>
      expect(await sessionStatus()).toBe("succeeded"),
    );
    expect(await storedPartsText()).not.toEqual(
      expect.arrayContaining([expect.stringContaining("data:")]),
    );
  });

  it("keeps a steering Sandbox upload as a marked text part, not the User's words", async () => {
    await seedSession();
    let releaseReply!: () => void;
    const replyGate = new Promise<void>((resolve) => {
      releaseReply = resolve;
    });
    providerState.doStream = (options) =>
      providerState.prompts.length === 1
        ? heldReply("First.", "t1", replyGate, options.abortSignal)
        : textReply("After upload.", "t2");

    const uploadNote = "User uploaded `data.csv` (12 B) to the Sandbox";
    const uploadPart = {
      type: "text",
      text: uploadNote,
      sandboxUpload: { path: "data.csv", size: 12 },
    };
    const response = await startLiveTurn();
    const liveText = response.text();
    await vi.waitFor(() => expect(providerState.prompts).toHaveLength(1));
    await steerEntry("entry-sandbox", "look at the upload", [
      {
        type: "data-sandbox-upload",
        data: { path: "data.csv", size: 12 },
      },
    ]);
    releaseReply();

    await vi.waitFor(
      async () => {
        expect(providerState.prompts).toHaveLength(2);
        expect((await inboxStates())[0]?.state).toBe("delivered");
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );

    expect(textOfUserMessage(promptOf(1).at(-1)!)).toContain(uploadNote);

    const liveChunks = sseChunksOf(await liveText);
    const liveSteering = liveChunks.find(
      (chunk) =>
        chunk.type === "steering-message" && chunk.id === "entry-sandbox",
    );
    expect(liveSteering?.parts).toEqual([
      { type: "text", text: "look at the upload" },
      uploadPart,
    ]);

    const reply = (await activeMessages())[1];
    const steeringPart = reply.parts.find(
      (part) => part.type === "steering-message" && part.id === "entry-sandbox",
    );
    expect(steeringPart).toMatchObject({ type: "steering-message" });
    if (steeringPart?.type !== "steering-message") {
      throw new Error("Expected the saved steering part");
    }
    expect(steeringPart.parts).toEqual([
      { type: "text", text: "look at the upload" },
      uploadPart,
    ]);

    const reloaded = await app.request(`${BASE}/${SESSION}`);
    expect(reloaded.status).toBe(200);
    const reloadedBody = (await reloaded.json()) as {
      messages: Array<{
        role: string;
        parts: Array<Record<string, unknown>>;
      }>;
    };
    const reloadedReply = reloadedBody.messages.at(-1);
    const reloadedSteering = reloadedReply?.parts.find(
      (part) => part.type === "steering-message" && part.id === "entry-sandbox",
    );
    expect(reloadedSteering?.parts).toEqual([
      { type: "text", text: "look at the upload" },
      uploadPart,
    ]);
    expect(JSON.stringify(reloadedSteering)).not.toContain(
      "data-sandbox-upload",
    );

    const next = await startLiveTurn({
      id: "u-next",
      text: "next",
      parentId: reply.id,
    });
    await vi.waitFor(() => expect(providerState.prompts).toHaveLength(3), {
      timeout: 10_000,
    });
    expect(userTextsOf(2)).toContain(`look at the upload${uploadNote}`);
    await next.body?.cancel();
    await vi.waitFor(async () =>
      expect(await sessionStatus()).toBe("succeeded"),
    );
  });

  it("leaves a steering message out when regenerating the reply", async () => {
    await seedSession();
    let releaseReply!: () => void;
    const replyGate = new Promise<void>((resolve) => {
      releaseReply = resolve;
    });
    providerState.doStream = (options) =>
      providerState.prompts.length === 1
        ? heldReply(
            "Original first step.",
            "t1",
            replyGate,
            options.abortSignal,
          )
        : providerState.prompts.length === 2
          ? textReply("Original second step.", "t2")
          : textReply("Regenerated.", "t3");

    await startLiveTurn();
    await vi.waitFor(() => expect(providerState.prompts).toHaveLength(1));
    await steerEntry("entry-1", "steer correction");
    releaseReply();
    await vi.waitFor(
      async () => {
        expect(providerState.prompts).toHaveLength(2);
        expect(await sessionStatus()).toBe("succeeded");
        expect((await inboxStates())[0]?.state).toBe("delivered");
      },
      { timeout: 10_000 },
    );
    const reply = (await activeMessages())[1];
    expect(reply.id).toBeTruthy();

    const response = await startTurn({
      scope: ownerScope(),
      agentSessionId: SESSION,
      request: {
        trigger: "regenerate-message",
        messageId: reply.id,
      },
      includeMemories: true,
      origin: "http://backend",
      caller: "owner",
    });
    await vi.waitFor(
      async () => {
        expect(providerState.prompts).toHaveLength(3);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );

    expect(rolesOf(2)).toEqual(["user"]);
    expect(userTextsOf(2)).toEqual(["hello"]);
    const regenerated = (await activeMessages())[1];
    expect(regenerated.id).not.toBe(reply.id);
    expect(
      regenerated.parts.some((part) => part.type === "steering-message"),
    ).toBe(false);
    expect(reply.parts.some((part) => part.type === "steering-message")).toBe(
      true,
    );
    await response.body?.cancel();
  });

  it("logs a failed Inbox read and tries again at the next step without failing the reply", async () => {
    await seedSession();
    await pg.exec(`
      UPDATE "agent"
      SET "tool_set_ids" = '["${HOLD_TOOL_SET}"]'::jsonb
      WHERE "id" = '${AGENT}'
    `);
    let started!: () => void;
    const toolStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    holdTool.started = started;
    holdTool.release = new Promise<void>((resolve) => {
      holdTool.released = resolve;
    });
    providerState.doStream = () => {
      if (providerState.prompts.length === 1) {
        return Promise.resolve({
          stream: convertArrayToReadableStream(
            toolCallChunks("holdWork", "tc1"),
          ),
        });
      }
      return textReply(
        providerState.prompts.length === 2 ? "Second step." : "Third step.",
        `t${providerState.prompts.length}`,
      );
    };

    await startLiveTurn();
    await toolStarted;
    await steerEntry("entry-1", "retry reading me");
    const failingUpdate = vi
      .spyOn(holder.db!, "update")
      .mockImplementationOnce(() => {
        throw new Error("read failed");
      });
    holdTool.released?.();

    await vi.waitFor(
      async () => {
        expect(providerState.prompts).toHaveLength(3);
        expect((await inboxStates())[0]?.state).toBe("delivered");
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    failingUpdate.mockRestore();
    expect(
      mockLogger.error.mock.calls.some(
        (call) => call[1] === "Failed to read the steering Inbox",
      ),
    ).toBe(true);
    expect(userTextsOf(1).join(" ")).not.toContain("retry reading me");
    expect(userTextsOf(2).at(-1)).toContain("retry reading me");
  });

  it("waits for a Tool approval and then joins the reply that carries on", async () => {
    await seedSession();
    await pg.exec(`
      UPDATE "agent"
      SET "tool_set_ids" = '["${HOLD_TOOL_SET}"]'::jsonb
      WHERE "id" = '${AGENT}'
    `);
    approvalGate.ask = true;
    holdTool.release = Promise.resolve();
    providerState.doStream = () => {
      if (providerState.prompts.length === 1) {
        return Promise.resolve({
          stream: convertArrayToReadableStream(
            toolCallChunks("holdWork", "tc1"),
          ),
        });
      }
      return textReply("After approval.", "t2");
    };

    await startLiveTurn();
    await vi.waitFor(
      async () => {
        const messages = await activeMessages();
        const pendingApproval = messages
          .at(-1)
          ?.parts.find(
            (part) =>
              (part as { state?: string }).state === "approval-requested",
          );
        expect(pendingApproval).toBeDefined();
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    expect(providerState.prompts).toHaveLength(1);

    await steerEntry("entry-approval", "after approval");
    await new Promise((resolve) => setImmediate(resolve));
    expect(await inboxStates()).toEqual([
      { id: "entry-approval", state: "waiting", taken_by: null },
    ]);
    expect(providerState.prompts).toHaveLength(1);

    const pending = (await activeMessages()).at(-1);
    if (!pending) throw new Error("Expected a pending approval reply");
    const pendingPart = pending.parts.find(
      (part) => (part as { state?: string }).state === "approval-requested",
    ) as unknown as { approval?: { id?: string } };
    const approvalId = pendingPart.approval?.id;
    if (!approvalId) throw new Error("Expected an approval request");

    const response = await startTurn({
      scope: ownerScope(),
      agentSessionId: SESSION,
      request: {
        trigger: "respond-to-approvals",
        messageId: pending.id,
        responses: [{ approvalId, approved: true }],
      },
      includeMemories: true,
      origin: "http://backend",
      caller: "owner",
    });
    await vi.waitFor(
      async () => {
        expect(providerState.prompts).toHaveLength(2);
        expect((await inboxStates())[0]?.state).toBe("delivered");
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    await response.body?.cancel();

    const call = conversationOf(1);
    expect(call.at(-1)?.role).toBe("user");
    expect(textOfUserMessage(call.at(-1)!)).toBe("after approval");
    expect(call.some((message) => message.role === "tool")).toBe(true);

    const messages = await activeMessages();
    const reply = messages.at(-1);
    expect(reply?.id).toBe(pending.id);
    expect(
      reply?.parts.some(
        (part) =>
          part.type === "steering-message" && part.id === "entry-approval",
      ),
    ).toBe(true);
  });

  it("claims a waiting steering entry once when two instances read it together", async () => {
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "run_claim", "run_heartbeat_at")
       VALUES ($1, $2, $3, 'running', 'instance-a', now())`,
      [SESSION, WORKSPACE, AGENT],
    );
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
       VALUES ($1, 'entry-race', 1, 'user', 'steer',
               '[{"type":"text","text":"once"}]'::jsonb, 'waiting')`,
      [SESSION],
    );
    const base = {
      orgId: ORG,
      workspaceId: WORKSPACE,
      agentSessionId: SESSION,
      origin: "http://backend",
      passthroughFileTypes: ["image/*"],
      textBudgetChars: 50_000,
    };
    const first = createInboxSteering({ ...base, claimToken: "instance-a" });
    const second = createInboxSteering({ ...base, claimToken: "instance-a" });

    await Promise.all([
      first.startAttempt().readInbox(),
      second.startAttempt().readInbox(),
    ]);

    const rows = await inboxStates();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.state).toBe("waiting");
    expect(rows[0]?.taken_by).toBe("instance-a");
  });

  it("takes a waiting steer entry left taken by a dead run while the Session holds this claim", async () => {
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "run_claim", "run_heartbeat_at")
       VALUES ($1, $2, $3, 'running', 'live-claim', now())`,
      [SESSION, WORKSPACE, AGENT],
    );
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state", "taken_by")
       VALUES ($1, 'entry-stale', 1, 'user', 'steer',
               '[{"type":"text","text":"after crash"}]'::jsonb, 'waiting', 'dead-claim')`,
      [SESSION],
    );
    const steering = createInboxSteering({
      orgId: ORG,
      workspaceId: WORKSPACE,
      agentSessionId: SESSION,
      claimToken: "live-claim",
      origin: "http://backend",
      passthroughFileTypes: ["image/*"],
      textBudgetChars: 50_000,
    });

    await steering.startAttempt().readInbox();

    expect(await inboxStates()).toEqual([
      { id: "entry-stale", state: "waiting", taken_by: "live-claim" },
    ]);
  });

  it("takes no steer entry once the Session no longer holds this run's claim", async () => {
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "run_claim", "run_heartbeat_at")
       VALUES ($1, $2, $3, 'running', 'current-claim', now())`,
      [SESSION, WORKSPACE, AGENT],
    );
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
       VALUES ($1, 'entry-lost', 1, 'user', 'steer',
               '[{"type":"text","text":"not mine"}]'::jsonb, 'waiting')`,
      [SESSION],
    );
    const steering = createInboxSteering({
      orgId: ORG,
      workspaceId: WORKSPACE,
      agentSessionId: SESSION,
      claimToken: "stale-claim",
      origin: "http://backend",
      passthroughFileTypes: ["image/*"],
      textBudgetChars: 50_000,
    });

    await steering.startAttempt().readInbox();

    expect(await inboxStates()).toEqual([
      { id: "entry-lost", state: "waiting", taken_by: null },
    ]);
  });

  it("never reads the Inbox for an A2A Session", async () => {
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "a2a_endpoint_id", "run_heartbeat_at")
       VALUES ($1, $2, $3, 'succeeded', 'ep-1', now())`,
      [SESSION, WORKSPACE, AGENT],
    );
    await steerEntry("entry-a2a", "should stay waiting");
    expect(await inboxStates()).toEqual([
      { id: "entry-a2a", state: "waiting", taken_by: null },
    ]);

    const response = await startTurn({
      scope: ownerScope(),
      agentSessionId: SESSION,
      request: {
        trigger: "submit",
        agentId: AGENT,
        message: {
          id: "u-a2a",
          role: "user",
          parts: [{ type: "text", text: "hello" }],
        },
        parentId: null,
      },
      includeMemories: true,
      origin: "http://backend",
      caller: "a2a",
    });
    await vi.waitFor(
      async () => {
        expect(providerState.prompts).toHaveLength(1);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    await response.body?.cancel();
    expect(userTextsOf(0)).toEqual(["hello"]);
    expect(await inboxStates()).toEqual([
      { id: "entry-a2a", state: "waiting", taken_by: null },
    ]);
  });

  it("never reads the Inbox for a Trigger run", async () => {
    await pg.exec(`
      INSERT INTO "trigger_run" ("id", "trigger_id", "status")
      VALUES ('trun-1', 'tr-2595', 'running');
      INSERT INTO "agent_session"
        ("id", "workspace_id", "agent_id", "status", "trigger_run_id", "run_heartbeat_at")
      VALUES ('${SESSION}', '${WORKSPACE}', '${AGENT}', 'succeeded', 'trun-1', now());
    `);
    await steerEntry("entry-trigger", "should stay waiting");

    const message = {
      id: "u-trigger",
      role: "user" as const,
      parts: [{ type: "text" as const, text: "trigger prompt" }],
    };
    const sink = new AgentSessionSink({
      orgId: ORG,
      workspaceId: WORKSPACE,
      ownerId: OWNER,
      message,
      parentId: null,
      agentId: AGENT,
      newAgentSession: { agentId: AGENT, triggerRunId: "trun-1" },
    });
    await agentRunner.generate({
      scope: {
        principal: {
          kind: "trigger",
          triggerId: "tr-2595",
          onBehalfOfUserId: OWNER,
          name: "Digest",
        },
        orgId: ORG,
        workspaceId: WORKSPACE,
        isWorkspaceOwner: true,
      },
      input: {
        runId: SESSION,
        request: { agentId: AGENT },
        messages: [message],
        includeMemories: false,
      },
      sink,
      options: { frontendUrl: "http://localhost:3000" },
    });

    expect(userTextsOf(0)).toEqual(["trigger prompt"]);
    expect(await inboxStates()).toEqual([
      { id: "entry-trigger", state: "waiting", taken_by: null },
    ]);
  });

  it("only marks an entry delivered when its steering part is already saved", async () => {
    await seedSession();
    await pg.query(
      `INSERT INTO "agent_session_message"
         ("agent_session_id", "id", "parent_id", "role", "parts")
       VALUES ($1, 'old-reply', null, 'assistant', $2::jsonb)`,
      [
        SESSION,
        JSON.stringify([
          {
            type: "steering-message",
            id: "entry-saved",
            parts: [{ type: "text", text: "already saved" }],
          },
        ]),
      ],
    );
    await pg.query(
      `INSERT INTO "agent_session_inbox"
         ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
       VALUES ($1, 'entry-saved', 1, 'user', 'steer',
               '[{"type":"text","text":"already saved"}]'::jsonb, 'waiting')`,
      [SESSION],
    );

    await startLiveTurn();
    await vi.waitFor(
      async () => {
        expect(providerState.prompts).toHaveLength(1);
        const rows = await inboxStates();
        expect(rows.map(({ id, state }) => ({ id, state }))).toEqual([
          { id: "entry-saved", state: "delivered" },
        ]);
        expect(await sessionStatus()).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    expect(userTextsOf(0)).toEqual(["hello"]);
    const messages = await activeMessages();
    const newReply = messages
      .filter((message) => message.role === "assistant")
      .at(-1);
    expect(
      newReply?.parts.some((part) => part.type === "steering-message"),
    ).toBe(false);
  });

  const providerDown = () =>
    new APICallError({
      message: "provider down",
      url: "https://provider.example/v1",
      requestBodyValues: {},
      statusCode: 401,
      isRetryable: false,
    });

  const seedClaimedSession = async (claim: string) => {
    await pg.query(
      `INSERT INTO "agent_session"
         ("id", "workspace_id", "agent_id", "status", "run_claim", "run_heartbeat_at")
       VALUES ($1, $2, $3, 'running', $4, now())`,
      [SESSION, WORKSPACE, AGENT, claim],
    );
  };

  const toolLookup = () => ({
    lookup: {
      inputSchema: z.object({}),
      execute: () => Promise.resolve("lookup result"),
    },
  });

  const runFallbackDrive = async ({
    primary,
    fallbackPrompts,
    claimToken,
  }: {
    primary: MockLanguageModelV3;
    fallbackPrompts: LanguageModelV3CallOptions["prompt"][];
    claimToken: string;
  }) => {
    const fallback = new MockLanguageModelV3({
      doStream: (options) => {
        fallbackPrompts.push(options.prompt);
        return textReply("Fallback answer.", "fb1");
      },
      doGenerate: () => Promise.reject(new Error("no generation in tests")),
    });
    const run = startRun({
      runId: `fallback-drive-${Math.random().toString(36).slice(2)}`,
      onTerminate: () => {},
    });
    const steering = createInboxSteering({
      orgId: ORG,
      workspaceId: WORKSPACE,
      agentSessionId: SESSION,
      claimToken,
      origin: "http://backend",
      passthroughFileTypes: ["image/*"],
      textBudgetChars: 50_000,
    });
    const drive = driveAgentSession({
      plan: {
        model: primary,
        usageModel: { providerId: "p1", model: "m1" },
        tools: toolLookup(),
        system: "primary prompt",
        maxSteps: 4,
        gateScope: {
          orgId: ORG,
          workspaceId: WORKSPACE,
          attended: true,
          toolSetIds: new Map(),
          readOnlyHints: new Map(),
        },
      },
      fallback: {
        plan: {
          model: fallback,
          usageModel: { providerId: "p2", model: "m2" },
          maxSteps: 4,
        },
        system: "fallback prompt",
      },
      run,
      modelMessages: [{ role: "user", content: "start" }],
      steering,
    });
    const reading = (async () => {
      for await (const _chunk of drive.response) void _chunk;
    })();
    for await (const _message of drive.snapshots) void _message;
    const result = await drive.done;
    await reading;
    return result;
  };

  it("keeps a steering message in the Fallback prompt when the primary fails on the step it joined", async () => {
    await seedClaimedSession("fallback-claim");
    const fallbackPrompts: LanguageModelV3CallOptions["prompt"][] = [];
    let primaryCalls = 0;
    const primary = new MockLanguageModelV3({
      doStream: async () => {
        primaryCalls += 1;
        if (primaryCalls === 1) {
          await pg.query(
            `INSERT INTO "agent_session_inbox"
               ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
             VALUES ($1, 'entry-fallback-1', 1, 'user', 'steer',
                     '[{"type":"text","text":"steer before failure"}]'::jsonb, 'waiting')`,
            [SESSION],
          );
          return {
            stream: convertArrayToReadableStream(
              toolCallChunks("lookup", "tc1"),
            ),
          };
        }
        throw providerDown();
      },
      doGenerate: () => Promise.reject(new Error("no generation in tests")),
    });

    const result = await runFallbackDrive({
      primary,
      fallbackPrompts,
      claimToken: "fallback-claim",
    });

    expect(result.status).toBe("succeeded");
    expect(fallbackPrompts).toHaveLength(1);
    expect(promptShape(fallbackPrompts[0] ?? [])).toEqual([
      { role: "system", content: "fallback prompt" },
      { role: "user", content: ["start"] },
      { role: "assistant", content: ["tool-call:lookup"] },
      { role: "tool", content: ["tool-result:lookup:lookup result"] },
      { role: "user", content: ["steer before failure"] },
    ]);
  });

  it("keeps a steering message before its completed step in the Fallback prompt", async () => {
    await seedClaimedSession("fallback-claim");
    const fallbackPrompts: LanguageModelV3CallOptions["prompt"][] = [];
    let primaryCalls = 0;
    const primary = new MockLanguageModelV3({
      doStream: async () => {
        primaryCalls += 1;
        if (primaryCalls === 1) {
          await pg.query(
            `INSERT INTO "agent_session_inbox"
               ("agent_session_id", "id", "position", "kind", "delivery", "parts", "state")
             VALUES ($1, 'entry-fallback-2', 1, 'user', 'steer',
                     '[{"type":"text","text":"steer on completed step"}]'::jsonb, 'waiting')`,
            [SESSION],
          );
          return {
            stream: convertArrayToReadableStream(
              toolCallChunks("lookup", "tc1"),
            ),
          };
        }
        if (primaryCalls === 2) {
          return {
            stream: convertArrayToReadableStream(
              toolCallChunks("lookup", "tc2"),
            ),
          };
        }
        throw providerDown();
      },
      doGenerate: () => Promise.reject(new Error("no generation in tests")),
    });

    const result = await runFallbackDrive({
      primary,
      fallbackPrompts,
      claimToken: "fallback-claim",
    });

    expect(result.status).toBe("succeeded");
    expect(fallbackPrompts).toHaveLength(1);
    expect(promptShape(fallbackPrompts[0] ?? [])).toEqual([
      { role: "system", content: "fallback prompt" },
      { role: "user", content: ["start"] },
      { role: "assistant", content: ["tool-call:lookup"] },
      { role: "tool", content: ["tool-result:lookup:lookup result"] },
      { role: "user", content: ["steer on completed step"] },
      { role: "assistant", content: ["tool-call:lookup"] },
      { role: "tool", content: ["tool-result:lookup:lookup result"] },
    ]);
  });
});
