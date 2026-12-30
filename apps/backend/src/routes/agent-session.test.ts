import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  dbError,
  mockNoSession,
  mockSession,
  resetMockDb,
  seedDb,
  useTempDiskStorage,
  putStoredFiles,
  isStored,
  flushAsyncWork,
  type Row,
  type Store,
} from "../test-utils.ts";
import { mockLogger } from "../test-setup.ts";
import type { FakeDbOptions } from "../fake-db.ts";
import { getStorage } from "../storage/index.ts";

const {
  mockPrepareTurn,
  mockValidateTurnAttachments,
  mockCancelRun,
  summaryGate,
} = vi.hoisted(() => ({
  mockPrepareTurn: vi.fn(),
  mockValidateTurnAttachments: vi.fn().mockResolvedValue(undefined),
  mockCancelRun: vi.fn(),
  summaryGate: {
    blocking: false,
    entered: undefined as (() => void) | undefined,
    release: undefined as (() => void) | undefined,
  },
}));

vi.mock("../runs/run-cancel.ts", () => ({ cancelRun: mockCancelRun }));

vi.mock("../services/agent-session-summary.ts", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../services/agent-session-summary.ts")
    >();
  return {
    ...actual,
    loadAgentSessionSummaries: async (
      ...args: Parameters<typeof actual.loadAgentSessionSummaries>
    ) => {
      if (summaryGate.blocking) {
        summaryGate.entered?.();
        await new Promise<void>((resolve) => {
          summaryGate.release = resolve;
        });
      }
      return actual.loadAgentSessionSummaries(...args);
    },
  };
});

vi.mock("../services/workspace-lock.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../services/workspace-lock.ts")>();
  return { ...actual, lockWorkspace: vi.fn(actual.lockWorkspace) };
});

vi.mock("../services/turn-execution.ts", () => ({
  prepareTurn: mockPrepareTurn,
  validateTurnAttachments: mockValidateTurnAttachments,
  drizzleTurnQueries: {},
}));

import { generateText } from "ai";
import app from "../server.ts";
import { lockWorkspace } from "../services/workspace-lock.ts";
import { runRegistry } from "../runs/run-registry.ts";
import { recoverStuckAgentSessions } from "../services/agent-session-run-lifecycle.ts";
import { NotFoundError, ValidationError } from "../errors.ts";
import { FileValidationError } from "../services/file-gate.ts";
import {
  retrieveMemorySnapshot,
  resolveMemoryPin,
  serializeMemorySnapshot,
  type MemorySnapshot,
} from "../services/memory-retrieval.ts";

vi.mock("ai", async () => {
  const actual = await vi.importActual("ai");
  return {
    ...actual,
    streamText: vi.fn(() => ({
      stream: new ReadableStream(),
      usage: Promise.resolve({ inputTokens: 0, outputTokens: 0 }),
    })),
    toUIMessageStream: vi.fn(
      () =>
        new ReadableStream({
          start(controller) {
            controller.close();
          },
        }),
    ),
    // why: a stream body is consumed once, so a shared Response leaves later turns locked
    createUIMessageStreamResponse: vi.fn(() => new Response("stream")),
    generateText: vi.fn().mockResolvedValue({
      output: { title: "Generated Title" },
    }),
    Output: {
      object: vi.fn().mockReturnValue({}),
    },
    convertToModelMessages: vi.fn().mockReturnValue([]),
    createIdGenerator: vi.fn().mockReturnValue(() => "msg-1"),
    stepCountIs: vi.fn(),
  };
});

vi.mock("@ai-sdk/openai", () => ({
  createOpenAI: vi
    .fn()
    .mockReturnValue(Object.assign(vi.fn(), { chat: vi.fn() })),
}));

vi.mock("@openrouter/ai-sdk-provider", () => ({
  createOpenRouter: vi.fn().mockReturnValue(vi.fn()),
}));

vi.mock("@ai-sdk/mcp", () => ({
  createMCPClient: vi.fn().mockResolvedValue({
    tools: vi.fn().mockResolvedValue({}),
    close: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock("../services/memory-retrieval.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/memory-retrieval.ts")>()),
  retrieveMemorySnapshot: vi.fn().mockResolvedValue({ facts: [], recaps: [] }),
  resolveMemoryPin: vi.fn().mockReturnValue({ reuse: false }),
}));

const stored = (
  id: string,
  parentId: string | null,
  role: "user" | "assistant",
  seconds: number,
  extra: Row = {},
): Row => ({
  agentSessionId: "chat-1",
  id,
  parentId,
  role,
  parts: [{ type: "text", text: id }],
  metadata: null,
  deletedAt: null,
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)),
  ...extra,
});

const DEFAULT_CREATED_AT = new Date("2026-01-01T00:00:00.000Z");

const withAgentSessionDefaults = (rows: Store): Store =>
  Object.hasOwn(rows, "agent_session")
    ? {
        ...rows,
        agent_session: rows.agent_session.map((row) => ({
          status: "succeeded",
          createdAt: DEFAULT_CREATED_AT,
          updatedAt: DEFAULT_CREATED_AT,
          ...row,
        })),
      }
    : rows;

const seedTenant = (
  rows: Store = {},
  owner = "user-1",
  options: FakeDbOptions = {},
) =>
  seedDb(
    {
      organization_member: [
        { id: "m1", userId: "user-1", organizationId: "org-1", role: "admin" },
      ],
      workspace: [
        {
          id: "ws-1",
          organizationId: "org-1",
          ownerId: owner,
          memoryExtractionProviderId: "memory-provider",
        },
      ],
      agent: [
        {
          id: "agent-1",
          workspaceId: "ws-1",
          organizationId: null,
          providerId: "p1",
          name: "Agent 1",
          description: "Helps",
          modelId: "m1",
        },
      ],
      ...withAgentSessionDefaults(rows),
    },
    {
      unique: {
        agent_session: [{ name: "agent_session_pkey", columns: ["id"] }],
      },
      ...options,
    },
  );

describe("Session Routes", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
    mockPrepareTurn.mockReset();
    mockValidateTurnAttachments.mockReset();
    mockValidateTurnAttachments.mockResolvedValue(undefined);
    vi.mocked(generateText).mockResolvedValue({
      output: { title: "Generated Title" },
    } as never);
    vi.mocked(resolveMemoryPin).mockReturnValue({ reuse: false });
    vi.mocked(retrieveMemorySnapshot).mockResolvedValue({
      facts: [],
      recaps: [],
    });
  });

  const orgId = "org-1";
  const workspaceId = "ws-1";
  const baseUrl = `/organizations/${orgId}/workspaces/${workspaceId}/sessions`;
  const hello = {
    id: "u1",
    role: "user",
    parts: [{ type: "text", text: "hello" }],
  };

  it("returns 404 for the old Chat paths", async () => {
    for (const path of ["chat", "chat/chat-1", "chat/chat-1/turns"]) {
      const res = await app.request(
        `/organizations/${orgId}/workspaces/${workspaceId}/${path}`,
        { method: path.endsWith("turns") ? "POST" : "GET" },
      );
      expect(res.status, path).toBe(404);
    }
  });

  describe("GET /", () => {
    it("should list sessions with their labels", async () => {
      mockSession();
      seedTenant({
        agent_session: [
          {
            id: "chat-1",
            workspaceId,
            title: "Ignored",
            activeLeafId: "u1",
          },
          { id: "chat-elsewhere", workspaceId: "ws-2", activeLeafId: "u1" },
        ],
        agent_session_message: [
          {
            agentSessionId: "chat-1",
            id: "u1",
            parentId: null,
            role: "user",
            parts: [{ type: "text", text: "First line\nSecond line" }],
            deletedAt: null,
          },
        ],
      });

      const res = await app.request(baseUrl);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        results: [
          {
            id: "chat-1",
            labelText: "First line",
            status: "succeeded",
            createdAt: DEFAULT_CREATED_AT.toISOString(),
            updatedAt: DEFAULT_CREATED_AT.toISOString(),
            lastActiveAt: DEFAULT_CREATED_AT.toISOString(),
          },
        ],
        totalCount: 1,
      });
    });

    it("leaves the recap out of the Sessions list", async () => {
      mockSession();
      seedTenant({
        agent_session: [{ id: "chat-1", workspaceId, activeLeafId: null }],
        agent_session_recap: [
          {
            agentSessionId: "chat-1",
            recap: "The recap.",
            coveredMessages: [],
          },
        ],
      });

      const res = await app.request(baseUrl);

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        results: Record<string, unknown>[];
      };
      expect(body.results[0]).not.toHaveProperty("recap");
    });

    it("labels file-only Sessions by the first file name and empty Sessions readably", async () => {
      mockSession();
      seedTenant({
        agent_session: [
          {
            id: "chat-file",
            workspaceId,
            activeLeafId: "u1",
            createdAt: new Date("2026-02-03T00:00:00.000Z"),
          },
          { id: "chat-empty", workspaceId, activeLeafId: null },
        ],
        agent_session_message: [
          {
            agentSessionId: "chat-file",
            id: "u1",
            parentId: null,
            role: "user",
            parts: [
              { type: "file", mediaType: "image/png", filename: "photo.png" },
            ],
            deletedAt: null,
          },
        ],
      });

      const res = await app.request(baseUrl);
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        results: { id: string; labelText: string }[];
      };
      expect(body.results.find((c) => c.id === "chat-file")?.labelText).toBe(
        "photo.png",
      );
      expect(body.results.find((c) => c.id === "chat-empty")?.labelText).toBe(
        "New session",
      );
    });

    it("orders by last activity, falling back to creation time, then id", async () => {
      mockSession();
      seedTenant({
        agent_session: [
          {
            id: "chat-tie-b",
            workspaceId,
            lastTurnAt: new Date("2026-02-01T00:00:00.000Z"),
          },
          {
            id: "chat-tie-a",
            workspaceId,
            lastTurnAt: new Date("2026-02-01T00:00:00.000Z"),
          },
          {
            id: "chat-no-turn",
            workspaceId,
            createdAt: new Date("2026-03-01T00:00:00.000Z"),
            lastTurnAt: null,
          },
          {
            id: "chat-old-turn",
            workspaceId,
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            lastTurnAt: new Date("2026-01-20T00:00:00.000Z"),
          },
        ],
      });

      const res = await app.request(baseUrl);

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        results: { id: string; lastActiveAt: string }[];
      };
      expect(body.results.map((row) => row.id)).toEqual([
        "chat-no-turn",
        "chat-tie-a",
        "chat-tie-b",
        "chat-old-turn",
      ]);
      expect(
        body.results.find((row) => row.id === "chat-no-turn")?.lastActiveAt,
      ).toBe("2026-03-01T00:00:00.000Z");
      expect(
        body.results.find((row) => row.id === "chat-tie-a")?.lastActiveAt,
      ).toBe("2026-02-01T00:00:00.000Z");
    });

    it("filters by Agent, kind and running status alone and together, and never lists Trigger runs", async () => {
      mockSession();
      seedTenant({
        agent_session: [
          {
            id: "int-ok-a1",
            workspaceId,
            agentId: "agent-1",
            status: "succeeded",
            lastTurnAt: new Date("2026-03-01T00:00:00.000Z"),
          },
          {
            id: "int-run-a1",
            workspaceId,
            agentId: "agent-1",
            status: "running",
            lastTurnAt: new Date("2026-02-01T00:00:00.000Z"),
          },
          {
            id: "int-run-a2",
            workspaceId,
            agentId: "agent-2",
            status: "running",
            lastTurnAt: new Date("2026-01-05T00:00:00.000Z"),
          },
          {
            id: "a2a-run-a1",
            workspaceId,
            agentId: "agent-1",
            status: "running",
            a2aEndpointId: "ep-1",
            a2aClientName: "Hermes",
            lastTurnAt: new Date("2026-01-20T00:00:00.000Z"),
          },
          {
            id: "a2a-ok-a1",
            workspaceId,
            agentId: "agent-1",
            status: "succeeded",
            a2aEndpointId: "ep-1",
            lastTurnAt: new Date("2026-01-10T00:00:00.000Z"),
          },
          {
            id: "trigger-a1",
            workspaceId,
            agentId: "agent-1",
            status: "running",
            triggerRunId: "tr-1",
            lastTurnAt: new Date("2026-01-02T00:00:00.000Z"),
          },
        ],
        trigger: [
          {
            id: "trig-1",
            workspaceId,
            agentId: "agent-1",
            name: "Nightly digest",
          },
        ],
        trigger_run: [
          {
            id: "tr-1",
            triggerId: "trig-1",
            startedAt: new Date("2026-01-02T00:00:00.000Z"),
          },
        ],
      });

      const list = async (query: string) => {
        const res = await app.request(`${baseUrl}?${query}`);
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
          results: Row[];
          totalCount: number;
        };
        return body;
      };

      const byAgent = await list("agentId=agent-1");
      expect(byAgent.results.map((row) => row.id)).toEqual([
        "int-ok-a1",
        "int-run-a1",
        "a2a-run-a1",
        "a2a-ok-a1",
      ]);
      expect(byAgent.totalCount).toBe(4);
      expect(
        byAgent.results.find((row) => row.id === "a2a-ok-a1"),
      ).toHaveProperty("a2aClientName", null);
      expect(
        byAgent.results.find((row) => row.id === "int-ok-a1"),
      ).not.toHaveProperty("a2aClientName");

      const interactive = await list("kind=interactive");
      expect(interactive.results.map((row) => row.id)).toEqual([
        "int-ok-a1",
        "int-run-a1",
        "int-run-a2",
      ]);
      expect(interactive.totalCount).toBe(3);

      const a2a = await list("kind=a2a");
      expect(a2a.results.map((row) => row.id)).toEqual([
        "a2a-run-a1",
        "a2a-ok-a1",
      ]);
      expect(a2a.totalCount).toBe(2);

      const running = await list("status=running");
      expect(running.results.map((row) => row.id)).toEqual([
        "int-run-a1",
        "a2a-run-a1",
        "int-run-a2",
      ]);
      expect(running.totalCount).toBe(3);

      const together = await list(
        "agentId=agent-1&kind=interactive&status=running",
      );
      expect(together.results.map((row) => row.id)).toEqual(["int-run-a1"]);
      expect(together.totalCount).toBe(1);

      const agentA2a = await list("agentId=agent-1&kind=a2a");
      expect(agentA2a.results.map((row) => row.id)).toEqual([
        "a2a-run-a1",
        "a2a-ok-a1",
      ]);
      expect(agentA2a.totalCount).toBe(2);

      const agentRunning = await list("agentId=agent-1&status=running");
      expect(agentRunning.results.map((row) => row.id)).toEqual([
        "int-run-a1",
        "a2a-run-a1",
      ]);
      expect(agentRunning.totalCount).toBe(2);

      const triggerRun = await list("kind=trigger_run");
      expect(triggerRun.results.map((row) => row.id)).toEqual(["trigger-a1"]);
      expect(triggerRun.totalCount).toBe(1);
      expect(triggerRun.results[0]).toMatchObject({
        id: "trigger-a1",
        triggerName: "Nightly digest",
        status: "running",
      });
      expect(triggerRun.results[0]).not.toHaveProperty("labelText");

      const automated = await list("kind=automated");
      expect(automated.results.map((row) => row.id)).toEqual([
        "a2a-run-a1",
        "a2a-ok-a1",
        "trigger-a1",
      ]);
      expect(automated.totalCount).toBe(3);
      expect(
        automated.results.find((row) => row.id === "a2a-run-a1"),
      ).toHaveProperty("a2aClientName", "Hermes");
      expect(
        automated.results.find((row) => row.id === "trigger-a1"),
      ).toMatchObject({ triggerName: "Nightly digest" });
      expect(
        automated.results.find((row) => row.id === "a2a-ok-a1"),
      ).toHaveProperty("a2aClientName", null);

      const agentAutomated = await list("agentId=agent-1&kind=automated");
      expect(agentAutomated.results.map((row) => row.id)).toEqual([
        "a2a-run-a1",
        "a2a-ok-a1",
        "trigger-a1",
      ]);
      expect(agentAutomated.totalCount).toBe(3);
    });

    it("answers an unknown Agent with an empty list, not a 404", async () => {
      mockSession();
      seedTenant({
        agent_session: [{ id: "chat-1", workspaceId, agentId: "agent-1" }],
      });

      const res = await app.request(`${baseUrl}?agentId=no-such-agent`);

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ results: [], totalCount: 0 });
    });

    it("lists only this Workspace's Sessions for a Shared Agent used in two Workspaces", async () => {
      mockSession();
      seedDb({
        organization_member: [
          {
            id: "m1",
            userId: "user-1",
            organizationId: "org-1",
            role: "admin",
          },
        ],
        workspace: [
          { id: "ws-1", organizationId: "org-1", ownerId: "user-1" },
          { id: "ws-2", organizationId: "org-1", ownerId: "user-1" },
        ],
        agent_session: [
          {
            id: "shared-in-ws1",
            workspaceId: "ws-1",
            agentId: "shared-agent",
            status: "succeeded",
            createdAt: DEFAULT_CREATED_AT,
            updatedAt: DEFAULT_CREATED_AT,
          },
          {
            id: "shared-in-ws2",
            workspaceId: "ws-2",
            agentId: "shared-agent",
            status: "succeeded",
            createdAt: DEFAULT_CREATED_AT,
            updatedAt: DEFAULT_CREATED_AT,
          },
        ],
      });

      const res = await app.request(`${baseUrl}?agentId=shared-agent`);

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        results: { id: string }[];
        totalCount: number;
      };
      expect(body.results.map((row) => row.id)).toEqual(["shared-in-ws1"]);
      expect(body.totalCount).toBe(1);
    });

    it.each(["kind=trigger", "status=succeeded"])(
      "rejects an unsupported %s with a 400",
      async (query) => {
        const { res, fake } = await listAgentSessions(query);
        expect(res.status).toBe(400);
        expect(
          fake.queries.some((record) => record.table === "agent_session"),
        ).toBe(false);
      },
    );

    it("rejects an unknown query key instead of silently ignoring it", async () => {
      mockSession();
      seedTenant();

      const res = await app.request(`${baseUrl}?tags=typescript`);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: unknown };
      expect(body.error).toBeTruthy();
    });

    it("should return all sessions when no filter is provided", async () => {
      mockSession();
      seedTenant({
        agent_session: [
          { id: "chat-1", workspaceId },
          { id: "chat-2", workspaceId },
          { id: "chat-3", workspaceId },
        ],
      });

      const res = await app.request(baseUrl);
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        results: { id: string; labelText: string; label?: string }[];
        totalCount: number;
      };
      expect(body.results.map((agentSession) => agentSession.id)).toEqual([
        "chat-1",
        "chat-2",
        "chat-3",
      ]);
      expect(body.totalCount).toBe(3);
      expect(
        body.results.every(
          (agentSession) => agentSession.labelText === "New session",
        ),
      ).toBe(true);
      expect(
        body.results.every((agentSession) => agentSession.label === undefined),
      ).toBe(true);
    });

    const listAgentSessions = async (query: string) => {
      mockSession();
      const fake = seedTenant();
      const res = await app.request(`${baseUrl}?${query}`);
      return { res, fake };
    };

    it("defaults to the first 100 sessions", async () => {
      mockSession();
      seedTenant({
        agent_session: Array.from({ length: 101 }, (_, index) => ({
          id: `chat-${index}`,
          workspaceId,
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)),
        })),
      });

      const res = await app.request(baseUrl);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { results: Row[]; totalCount: number };
      expect(body.totalCount).toBe(101);
      expect(body.results).toHaveLength(100);
      expect(body.results[0].id).toBe("chat-100");
      expect(body.results.at(-1)?.id).toBe("chat-1");
    });

    it.each(["limit=0", "limit=101", "limit=abc", "limit=1.5", "offset=-1"])(
      "rejects %s with a 400",
      async (query) => {
        const { res, fake } = await listAgentSessions(query);
        expect(res.status).toBe(400);
        const body = (await res.json()) as { error?: unknown };
        expect(Object.keys(body)).toEqual(["error"]);
        expect(
          fake.queries.some((record) => record.table === "agent_session"),
        ).toBe(false);
      },
    );
  });

  describe("A2A Sessions", () => {
    it("are labelled with the client's name in the list and on the Session", async () => {
      mockSession();
      seedTenant({
        agent_session: [
          {
            id: "chat-a2a",
            workspaceId,
            title: "From Telegram",
            a2aTokenId: "tok-1",
            a2aEndpointId: "ep-1",
            a2aClientName: "Telegram via Hermes",
          },
          { id: "chat-ui", workspaceId, title: "Mine", a2aTokenId: null },
        ],
      });

      const list = (await (await app.request(baseUrl)).json()) as {
        results: Row[];
      };
      const one = (await (
        await app.request(`${baseUrl}/chat-a2a`)
      ).json()) as Row;

      const byId = (id: string) =>
        list.results.find((agentSession) => agentSession.id === id);
      expect(byId("chat-a2a")?.a2aClientName).toBe("Telegram via Hermes");
      expect(byId("chat-ui")).not.toHaveProperty("a2aClientName");
      expect(one.a2aClientName).toBe("Telegram via Hermes");
      expect(one.readOnlyReason).toBe("a2a_client");
      expect(one).not.toHaveProperty("a2aTokenId");
      expect(one).not.toHaveProperty("a2aEndpointId");
      expect(byId("chat-a2a")).not.toHaveProperty("tags");
      expect(one).not.toHaveProperty("tags");
    });

    it("keep the client's name and read-only reason once the token is deleted", async () => {
      mockSession();
      seedTenant({
        agent_session: [
          {
            id: "chat-a2a",
            workspaceId,
            title: "From Telegram",
            a2aTokenId: null,
            a2aEndpointId: "ep-1",
            a2aClientName: "Telegram via Hermes",
          },
        ],
      });

      const list = (await (await app.request(baseUrl)).json()) as {
        results: Row[];
      };
      const one = (await (
        await app.request(`${baseUrl}/chat-a2a`)
      ).json()) as Row;

      expect(list.results[0].a2aClientName).toBe("Telegram via Hermes");
      expect(one.a2aClientName).toBe("Telegram via Hermes");
      expect(one.readOnlyReason).toBe("a2a_client");
    });

    it("leave readOnlyReason off a Session started in the UI", async () => {
      mockSession();
      seedTenant({
        agent_session: [{ id: "chat-ui", workspaceId, activeLeafId: null }],
      });

      const res = await app.request(`${baseUrl}/chat-ui`);

      expect(res.status).toBe(200);
      expect(await res.json()).not.toHaveProperty("readOnlyReason");
    });

    describe("read-only to the Owner", () => {
      const readOnlyMessage =
        "This Session belongs to an A2A client and can't be changed here";

      const seedA2a = (extra: Row = {}) =>
        seedTenant({
          agent_session: [
            {
              id: "chat-a2a",
              workspaceId,
              agentId: "agent-1",
              status: "succeeded",
              activeLeafId: "a1",
              a2aEndpointId: "ep-1",
              a2aClientName: "Telegram via Hermes",
              ...extra,
            },
          ],
          agent_session_message: [
            stored("u1", null, "user", 1, { agentSessionId: "chat-a2a" }),
            stored("a1", "u1", "assistant", 2, {
              agentSessionId: "chat-a2a",
              parts: [
                { type: "text", text: "a1" },
                {
                  type: "tool-wipe",
                  toolCallId: "tc1",
                  state: "approval-requested",
                  input: { path: "/data" },
                  approval: { id: "ap1", requestReason: "Looks risky." },
                },
              ],
            }),
          ],
        });

      const ask = (path: string, method: string, body?: unknown) =>
        app.request(`${baseUrl}${path}`, {
          method,
          ...(body === undefined
            ? {}
            : {
                body: JSON.stringify(body),
                headers: { "Content-Type": "application/json" },
              }),
        });

      const turn = (trigger: "submit" | "regenerate-message") =>
        trigger === "submit"
          ? {
              trigger,
              agentId: "agent-1",
              message: {
                id: "u2",
                role: "user",
                parts: [{ type: "text", text: "hi" }],
              },
              parentId: "a1",
            }
          : {
              trigger,
              agentId: "agent-1",
              messageId: "a1",
            };

      const stateOf = (fake: ReturnType<typeof seedDb>) => ({
        session: {
          activeLeafId: fake.tables.agent_session[0].activeLeafId,
          status: fake.tables.agent_session[0].status,
        },
        messages: fake.tables.agent_session_message.map((row) => ({
          id: row.id,
          deletedAt: row.deletedAt,
          parts: row.parts,
        })),
        summaries: fake.tables.agent_session_summary,
      });

      it.each([
        ["a turn", () => ask("/chat-a2a/turns", "POST", turn("submit"))],
        [
          "an edit",
          () =>
            ask("/chat-a2a/turns", "POST", {
              trigger: "submit",
              agentId: "agent-1",
              message: {
                id: "u1",
                role: "user",
                parts: [{ type: "text", text: "edited" }],
              },
              parentId: null,
            }),
        ],
        [
          "a regenerate",
          () => ask("/chat-a2a/turns", "POST", turn("regenerate-message")),
        ],
        [
          "an approval answer",
          () =>
            ask("/chat-a2a/turns", "POST", {
              trigger: "respond-to-approvals",
              agentId: "agent-1",
              messageId: "a1",
              responses: [{ approvalId: "ap1", approved: true }],
            }),
        ],
        ["a compaction", () => ask("/chat-a2a/compact", "POST", {})],
        ["a message delete", () => ask("/chat-a2a/messages/u1", "DELETE")],
        [
          "an active-leaf switch",
          () => ask("/chat-a2a/active-leaf", "PUT", { messageId: "u1" }),
        ],
      ])("refuses %s with 409 and changes nothing", async (_, request) => {
        mockSession();
        const fake = seedA2a();
        const before = stateOf(fake);

        const res = await request();

        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ error: readOnlyMessage });
        expect(stateOf(fake)).toEqual(before);
        expect(mockPrepareTurn).not.toHaveBeenCalled();
      });

      it("stops a running Session", async () => {
        mockSession();
        seedA2a({ status: "running", runHeartbeatAt: new Date() });

        const res = await ask("/chat-a2a/cancel", "POST");

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({
          message: "Cancellation requested",
        });
        expect(mockCancelRun).toHaveBeenCalledWith("chat-a2a", {
          workspaceId,
        });
      });

      it("deletes the Session", async () => {
        mockSession();
        const fake = seedA2a();

        const res = await ask("/chat-a2a", "DELETE");

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ message: "Session deleted" });
        expect(fake.tables.agent_session).toEqual([]);
      });

      it("409s a Session delete while it is running, leaving it in place", async () => {
        mockSession();
        const fake = seedA2a({
          status: "running",
          runHeartbeatAt: new Date(),
        });

        const res = await ask("/chat-a2a", "DELETE");

        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({
          error: "A reply is still being written in this Session",
        });
        expect(fake.tables.agent_session).toHaveLength(1);
      });

      it("reads the Session with its client name and read-only reason", async () => {
        mockSession();
        seedA2a();

        const res = await app.request(`${baseUrl}/chat-a2a`);

        expect(res.status).toBe(200);
        const body = (await res.json()) as Row;
        expect(body).toMatchObject({
          id: "chat-a2a",
          a2aClientName: "Telegram via Hermes",
          readOnlyReason: "a2a_client",
        });
        expect(body).not.toHaveProperty("a2aEndpointId");
      });

      it("stays read-only after its endpoint is deleted", async () => {
        mockSession();
        const fake = seedTenant({
          agent_session: [
            {
              id: "chat-a2a",
              workspaceId,
              agentId: "agent-1",
              status: "succeeded",
              activeLeafId: "a1",
              a2aEndpointId: "ep-1",
              a2aClientName: "Telegram via Hermes",
            },
          ],
          agent_session_message: [
            stored("u1", null, "user", 1, { agentSessionId: "chat-a2a" }),
            stored("a1", "u1", "assistant", 2, {
              agentSessionId: "chat-a2a",
            }),
          ],
          agent: [
            {
              id: "agent-1",
              workspaceId,
              organizationId: null,
              providerId: "p-1",
              modelId: "m-1",
            },
          ],
          a2a_endpoint: [
            {
              id: "ep-1",
              workspaceId,
              agentId: "agent-1",
              name: "Support",
              description: "Answers support questions",
              enabled: true,
            },
          ],
        });

        const deleted = await app.request(
          `/organizations/${orgId}/workspaces/${workspaceId}/a2a-endpoints/ep-1`,
          { method: "DELETE" },
        );
        expect(deleted.status).toBe(200);
        expect(fake.tables.a2a_endpoint).toEqual([]);

        const read = (await (
          await app.request(`${baseUrl}/chat-a2a`)
        ).json()) as Row;
        expect(read.readOnlyReason).toBe("a2a_client");

        const res = await ask("/chat-a2a/compact", "POST", {});
        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ error: readOnlyMessage });
      });
    });
  });

  describe("Trigger-run Sessions", () => {
    const seedRunAgentSession = () =>
      seedTenant({
        agent_session: [
          {
            id: "run-1",
            workspaceId,
            title: "Digest · 2026-11-07 09:00 UTC",
            triggerRunId: "run-1",
            activeLeafId: null,
          },
          {
            id: "chat-ui",
            workspaceId,
            title: "My digest notes",
            triggerRunId: null,
          },
        ],
      });

    it("are left out of the list when no kind is named, and listed under kind=trigger_run and kind=automated", async () => {
      mockSession();
      seedRunAgentSession();

      const list = async (query = "") =>
        (await (await app.request(`${baseUrl}${query}`)).json()) as {
          results: Row[];
          totalCount: number;
        };

      const all = await list();
      expect(all.results.map((agentSession) => agentSession.id)).toEqual([
        "chat-ui",
      ]);
      expect(all.totalCount).toBe(1);

      const runs = await list("?kind=trigger_run");
      expect(runs.results.map((agentSession) => agentSession.id)).toEqual([
        "run-1",
      ]);
      expect(runs.totalCount).toBe(1);
      expect(runs.results[0]).not.toHaveProperty("labelText");

      const automated = await list("?kind=automated");
      expect(automated.results.map((agentSession) => agentSession.id)).toEqual([
        "run-1",
      ]);
      expect(automated.totalCount).toBe(1);
    });

    it("are read by id", async () => {
      mockSession();
      seedRunAgentSession();

      const res = await app.request(`${baseUrl}/run-1`);

      expect(res.status).toBe(200);
      const one = (await res.json()) as Row;
      expect(one).toMatchObject({
        id: "run-1",
        readOnlyReason: "trigger_run",
      });
      expect(one).not.toHaveProperty("triggerRunId");
      expect(one).not.toHaveProperty("tags");
    });

    it("keeps being labelled after its Trigger and run start", async () => {
      mockSession();
      seedTenant({
        agent_session: [
          {
            id: "run-1",
            workspaceId,
            triggerRunId: "run-1",
            activeLeafId: "u1",
          },
        ],
        trigger: [{ id: "trig-1", name: "Nightly digest" }],
        trigger_run: [
          {
            id: "run-1",
            triggerId: "trig-1",
            startedAt: new Date("2026-08-30T12:30:00.000Z"),
          },
        ],
        agent_session_message: [
          stored("u1", null, "user", 1, { agentSessionId: "run-1" }),
        ],
      });

      const res = await app.request(`${baseUrl}/run-1`);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        id: "run-1",
        label: "Nightly digest · 2026-08-30 12:30 UTC",
      });
    });

    describe("read-only", () => {
      const runAgentSession = () =>
        seedTenant({
          agent_session: [
            {
              id: "run-1",
              workspaceId,
              title: "Digest · 2026-11-07 09:00 UTC",
              triggerRunId: "run-1",
              activeLeafId: "a1",
            },
          ],
          agent_session_message: [
            stored("u1", null, "user", 1, { agentSessionId: "run-1" }),
            stored("a1", "u1", "assistant", 2, { agentSessionId: "run-1" }),
          ],
        });

      const ask = (path: string, method: string, body?: unknown) =>
        app.request(`${baseUrl}${path}`, {
          method,
          ...(body === undefined
            ? {}
            : {
                body: JSON.stringify(body),
                headers: { "Content-Type": "application/json" },
              }),
        });

      const turn = (trigger: "submit" | "regenerate-message") =>
        trigger === "submit"
          ? {
              trigger,
              agentId: "agent-1",
              message: {
                id: "u2",
                role: "user",
                parts: [{ type: "text", text: "hi" }],
              },
              parentId: "a1",
            }
          : {
              trigger,
              agentId: "agent-1",
              messageId: "a1",
            };

      it.each([
        ["a turn", () => ask("/run-1/turns", "POST", turn("submit"))],
        [
          "a regenerate",
          () => ask("/run-1/turns", "POST", turn("regenerate-message")),
        ],
        [
          "an approval answer",
          () =>
            ask("/run-1/turns", "POST", {
              trigger: "respond-to-approvals",
              agentId: "agent-1",
              messageId: "a1",
              responses: [{ approvalId: "call-1", approved: true }],
            }),
        ],
        ["a compaction", () => ask("/run-1/compact", "POST", {})],
        ["a message delete", () => ask("/run-1/messages/u1", "DELETE")],
        [
          "an active-leaf switch",
          () => ask("/run-1/active-leaf", "PUT", { messageId: "u1" }),
        ],
        ["a Session delete", () => ask("/run-1", "DELETE")],
      ])("refuses %s with 409 and changes nothing", async (_, request) => {
        mockSession();
        const fake = runAgentSession();

        const res = await request();

        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({
          error: "A Trigger run's Session is read-only",
        });
        expect(fake.tables.agent_session).toHaveLength(1);
        expect(fake.tables.agent_session[0].activeLeafId).toBe("a1");
        expect(fake.tables.agent_session_message.map((row) => row.id)).toEqual([
          "u1",
          "a1",
        ]);
        expect(fake.tables.agent_session_message[0].deletedAt).toBeNull();
        expect(mockPrepareTurn).not.toHaveBeenCalled();
      });

      it("still cancels, because the Session id is the run id", async () => {
        mockSession();
        runAgentSession();

        const res = await ask("/run-1/cancel", "POST");

        expect(res.status).toBe(200);
        expect(mockCancelRun).toHaveBeenCalledWith("run-1", { workspaceId });
      });
    });
  });

  describe("GET /:agentSessionId", () => {
    it("returns the Active path and the tree, and nothing internal", async () => {
      mockSession();
      seedTenant({
        agent_session: [
          {
            id: "chat-1",
            workspaceId,
            title: "Session 1",
            activeLeafId: "a1",
            memoryCursorId: "a1",
            memoryExtractionStatus: "completed",
            lastMemoryProcessedAt: new Date(),
            memoryAttempts: 2,
            memoryClaim: "claim-token",
            memoryClaimedAt: new Date(),
            memorySnapshot: "pinned",
            lastTurnAt: new Date(),
            runHeartbeatAt: new Date(),
            a2aEndpointId: "ep-1",
          },
        ],
        agent_session_message: [
          stored("u1", null, "user", 1, {
            parts: [
              {
                type: "file",
                mediaType: "image/png",
                url: "storage://org-1/ws-1/chat-1/u1/0-aaaaaaaa.png",
              },
            ],
          }),
          stored("a1", "u1", "assistant", 2),
          stored("a1b", "u1", "assistant", 3),
          stored("a1c", "u1", "assistant", 4, { deletedAt: new Date() }),
        ],
      });

      vi.stubEnv("BETTER_AUTH_URL", "https://chat.example.com/api");
      const res = await app.request(`${baseUrl}/chat-1`);
      vi.unstubAllEnvs();

      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toMatchObject({
        id: "chat-1",
        labelText: "New session",
      });
      expect(body).not.toHaveProperty("label");
      expect(body).not.toHaveProperty("tags");
      expect(body.messages).toEqual([
        {
          id: "u1",
          role: "user",
          parts: [
            {
              type: "file",
              mediaType: "image/png",
              url: "https://chat.example.com/api/files/org-1/ws-1/chat-1/u1/0-aaaaaaaa.png",
            },
          ],
        },
        { id: "a1", role: "assistant", parts: [{ type: "text", text: "a1" }] },
      ]);
      expect(body.tree).toEqual([
        { id: "u1", parentId: null },
        { id: "a1", parentId: "u1" },
        { id: "a1b", parentId: "u1" },
      ]);
      expect(body).not.toHaveProperty("activeLeafId");
      expect(body).not.toHaveProperty("memoryCursorId");
      expect(body).not.toHaveProperty("memoryExtractionStatus");
      expect(body).not.toHaveProperty("lastMemoryProcessedAt");
      expect(body).not.toHaveProperty("memoryAttempts");
      expect(body).not.toHaveProperty("memoryClaim");
      expect(body).not.toHaveProperty("memoryClaimedAt");
      expect(body).not.toHaveProperty("memorySnapshot");
      expect(body).not.toHaveProperty("lastTurnAt");
      expect(body).not.toHaveProperty("runHeartbeatAt");
      expect(body).not.toHaveProperty("a2aEndpointId");
    });

    it("runs the independent Session queries together", async () => {
      mockSession();
      const fake = seedTenant({
        agent_session: [{ id: "chat-1", workspaceId, activeLeafId: "u1" }],
        agent_session_message: [stored("u1", null, "user", 1)],
        agent_session_recap: [
          {
            agentSessionId: "chat-1",
            recap: "The recap.",
            coveredMessages: [],
            updatedAt: new Date("2026-03-01T00:00:00.000Z"),
          },
        ],
      });
      const entered = Promise.withResolvers<void>();
      summaryGate.blocking = true;
      summaryGate.entered = entered.resolve;
      try {
        const pending = app.request(`${baseUrl}/chat-1`);
        await entered.promise;
        await flushAsyncWork();

        expect(
          fake.queries.some((row) => row.table === "agent_session_recap"),
        ).toBe(true);

        summaryGate.release?.();
        const res = await pending;
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({
          recap: { text: "The recap." },
          messages: [{ id: "u1", role: "user" }],
        });
      } finally {
        summaryGate.blocking = false;
        summaryGate.entered = undefined;
        summaryGate.release?.();
        summaryGate.release = undefined;
      }
    });

    it("returns the Session recap, or null when it has none", async () => {
      mockSession();
      const updatedAt = new Date("2026-03-01T12:00:00.000Z");
      seedTenant({
        agent_session: [
          { id: "chat-recap", workspaceId, activeLeafId: null },
          { id: "chat-none", workspaceId, activeLeafId: null },
        ],
        agent_session_recap: [
          {
            agentSessionId: "chat-recap",
            recap: "First line\nSecond line",
            coveredMessages: [],
            createdAt: updatedAt,
            updatedAt,
          },
        ],
      });

      const withRecap = await app.request(`${baseUrl}/chat-recap`);
      expect(withRecap.status).toBe(200);
      expect(await withRecap.json()).toMatchObject({
        recap: {
          text: "First line\nSecond line",
          updatedAt: updatedAt.toISOString(),
        },
      });

      const withoutRecap = await app.request(`${baseUrl}/chat-none`);
      expect(withoutRecap.status).toBe(200);
      expect(await withoutRecap.json()).toMatchObject({ recap: null });
    });

    it("shows the recap to an Org Admin who does not own the Workspace", async () => {
      mockSession();
      const updatedAt = new Date("2026-03-01T12:00:00.000Z");
      seedTenant(
        {
          agent_session: [{ id: "chat-1", workspaceId, activeLeafId: null }],
          agent_session_recap: [
            {
              agentSessionId: "chat-1",
              recap: "The recap.",
              coveredMessages: [],
              createdAt: updatedAt,
              updatedAt,
            },
          ],
        },
        "user-2",
      );

      const res = await app.request(`${baseUrl}/chat-1`);

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        recap: { text: "The recap." },
      });
    });
  });

  it("returns lastActiveAt from the last turn, or creation time before any turn", async () => {
    mockSession();
    const lastTurnAt = new Date("2026-02-02T00:00:00.000Z");
    const createdAt = new Date("2026-01-03T00:00:00.000Z");
    seedTenant({
      agent_session: [
        {
          id: "chat-turned",
          workspaceId,
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          lastTurnAt,
        },
        { id: "chat-new", workspaceId, createdAt, lastTurnAt: null },
      ],
    });

    const turned = await app.request(`${baseUrl}/chat-turned`);
    expect(turned.status).toBe(200);
    expect(await turned.json()).toMatchObject({
      lastActiveAt: lastTurnAt.toISOString(),
    });

    const fresh = await app.request(`${baseUrl}/chat-new`);
    expect(fresh.status).toBe(200);
    expect(await fresh.json()).toMatchObject({
      lastActiveAt: createdAt.toISOString(),
    });
  });

  describe("POST /", () => {
    const validTurn = {
      stream: { model: {}, tools: {}, system: "", messages: [], maxSteps: 1 },
      resolved: { agentId: "agent-1", providerId: "p1", modelId: "m1" },
      dispose: vi.fn().mockResolvedValue(undefined),
    };

    it("refuses a Session whose stored Agent is detached, even when no Agent is named", async () => {
      mockSession();
      seedTenant({
        agent_session: [{ id: "chat-gone", workspaceId, agentId: "gone" }],
        agent: [
          {
            id: "agent-1",
            workspaceId,
            organizationId: null,
            providerId: "p1",
            modelId: "m1",
          },
          {
            id: "gone",
            workspaceId: null,
            organizationId: "org-1",
            providerId: "p1",
            modelId: "m1",
          },
        ],
      });

      const res = await app.request(`${baseUrl}/chat-gone/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          message: hello,
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error: "This Session's Agent is no longer attached to this Workspace",
      });
      expect(mockPrepareTurn).not.toHaveBeenCalled();
    });

    it("refuses to switch to another Agent, storing nothing", async () => {
      mockSession();
      const fake = seedTenant({
        agent_session: [
          {
            id: "chat-switch",
            workspaceId,
            agentId: "agent-1",
            activeLeafId: "u1",
          },
        ],
        agent_session_message: [
          stored("u1", null, "user", 1, { agentSessionId: "chat-switch" }),
        ],
        agent: [
          {
            id: "agent-1",
            workspaceId,
            organizationId: null,
            providerId: "p1",
            modelId: "m1",
          },
          {
            id: "agent-2",
            workspaceId,
            organizationId: null,
            providerId: "p1",
            modelId: "m1",
          },
        ],
      });
      mockPrepareTurn.mockResolvedValue(validTurn);

      const res = await app.request(`${baseUrl}/chat-switch/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          agentId: "agent-2",
          message: hello,
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error: "This Session belongs to another Agent",
      });
      expect(mockPrepareTurn).not.toHaveBeenCalled();
      expect(fake.tables.agent_session_message).toHaveLength(1);
      expect(fake.tables.agent_session[0]).toMatchObject({
        agentId: "agent-1",
        activeLeafId: "u1",
      });
    });

    it("continues a Session last used long ago", async () => {
      mockSession();
      seedTenant({
        agent_session: [
          {
            id: "chat-old",
            workspaceId,
            agentId: "agent-1",
            activeLeafId: null,
            lastTurnAt: new Date("2020-01-01T00:00:00.000Z"),
            updatedAt: new Date("2020-01-01T00:00:00.000Z"),
            runHeartbeatAt: new Date("2020-01-01T00:00:00.000Z"),
          },
        ],
        agent: [
          {
            id: "agent-1",
            workspaceId,
            organizationId: null,
            providerId: "p1",
            modelId: "m1",
          },
        ],
      });
      mockPrepareTurn.mockResolvedValue(validTurn);

      const res = await app.request(`${baseUrl}/chat-old/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          message: hello,
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(200);
      expect(mockPrepareTurn.mock.calls[0]?.[0]).toMatchObject({
        request: { agentId: "agent-1" },
      });
    });

    it("runs a hidden Agent in its own Session", async () => {
      mockSession();
      seedTenant({
        agent: [
          {
            id: "agent-1",
            workspaceId,
            organizationId: null,
            providerId: "p1",
            modelId: "m1",
          },
        ],
        workspace_agent_hidden: [{ workspaceId, agentId: "agent-1" }],
      });
      mockPrepareTurn.mockResolvedValue(validTurn);

      const res = await app.request(`${baseUrl}/chat-hidden/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          agentId: "agent-1",
          message: hello,
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(200);
      expect(mockPrepareTurn.mock.calls[0]?.[0]).toMatchObject({
        request: { agentId: "agent-1" },
      });
    });

    it("runs turns in two Sessions with the same Agent at once and both finish", async () => {
      mockSession();
      const fake = seedTenant({
        agent: [
          {
            id: "agent-1",
            workspaceId,
            organizationId: null,
            providerId: "p1",
            modelId: "m1",
          },
        ],
      });
      fake.tables.agent_session = [];
      fake.tables.agent_session_message = [];
      mockPrepareTurn.mockResolvedValue(validTurn);

      const send = (agentSessionId: string) =>
        app.request(`${baseUrl}/${agentSessionId}/turns`, {
          method: "POST",
          body: JSON.stringify({
            trigger: "submit",
            agentId: "agent-1",
            message: hello,
            parentId: null,
          }),
          headers: { "Content-Type": "application/json" },
        });
      const responses = await Promise.all([send("chat-a"), send("chat-b")]);

      expect(responses.map((res) => res.status)).toEqual([200, 200]);
      await vi.waitFor(() => {
        expect(fake.tables.agent_session).toEqual([
          expect.objectContaining({
            id: "chat-a",
            agentId: "agent-1",
            status: "succeeded",
          }),
          expect.objectContaining({
            id: "chat-b",
            agentId: "agent-1",
            status: "succeeded",
          }),
        ]);
      });
      expect(
        fake.tables.agent_session
          .map((row) => [row.id, row.status])
          .sort(([a], [b]) => String(a).localeCompare(String(b))),
      ).toEqual([
        ["chat-a", "succeeded"],
        ["chat-b", "succeeded"],
      ]);
    });

    it("only lets the Workspace Owner start a turn, while an Org Admin can read", async () => {
      mockSession({ id: "admin-1" });
      seedTenant(
        {
          organization_member: [
            {
              id: "m1",
              userId: "admin-1",
              organizationId: "org-1",
              role: "admin",
            },
          ],
          agent_session: [
            {
              id: "chat-1",
              workspaceId,
              agentId: "agent-1",
              activeLeafId: null,
            },
          ],
          agent: [
            {
              id: "agent-1",
              workspaceId,
              organizationId: null,
              providerId: "p1",
              modelId: "m1",
            },
          ],
        },
        "user-2",
      );

      const read = await app.request(`${baseUrl}/chat-1`);
      expect(read.status).toBe(200);
      const turn = await app.request(`${baseUrl}/chat-1/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          message: hello,
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });
      expect(turn.status).toBe(403);
      expect(mockPrepareTurn).not.toHaveBeenCalled();
    });

    it("lets the new Owner continue a Session kept through a Workspace transfer", async () => {
      mockSession({
        id: "new-owner",
        name: "Nina",
        email: "nina@example.com",
      });
      seedTenant(
        {
          organization_member: [
            {
              id: "m-new",
              userId: "new-owner",
              organizationId: "org-1",
              role: "admin",
            },
          ],
          agent_session: [
            {
              id: "chat-transferred",
              workspaceId,
              agentId: "agent-1",
              activeLeafId: "u1",
            },
          ],
          agent_session_message: [
            stored("u1", null, "user", 1, {
              agentSessionId: "chat-transferred",
            }),
          ],
          agent: [
            {
              id: "agent-1",
              workspaceId,
              organizationId: null,
              providerId: "p1",
              modelId: "m1",
            },
          ],
        },
        "new-owner",
      );
      mockPrepareTurn.mockResolvedValue(validTurn);

      const res = await app.request(`${baseUrl}/chat-transferred/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          message: { ...hello, id: "u2" },
          parentId: "u1",
        }),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(200);
      expect(mockPrepareTurn.mock.calls[0]?.[0]).toMatchObject({
        request: { agentId: "agent-1" },
      });
    });

    it("continues an existing Session on its own Agent when the request omits one", async () => {
      mockSession();
      seedTenant({
        agent_session: [
          {
            id: "chat-continue",
            workspaceId,
            agentId: "agent-1",
            activeLeafId: null,
          },
        ],
        agent: [
          {
            id: "agent-1",
            workspaceId,
            organizationId: null,
            providerId: "p1",
            modelId: "m1",
          },
        ],
      });
      mockPrepareTurn.mockResolvedValue(validTurn);

      const res = await app.request(`${baseUrl}/chat-continue/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          message: hello,
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(200);
      expect(mockPrepareTurn.mock.calls[0]?.[0]).toMatchObject({
        request: { agentId: "agent-1" },
      });
    });

    it("continues a detached Shared Agent's Session after it is attached again", async () => {
      mockSession();
      const fake = seedTenant({
        agent_session: [
          {
            id: "chat-shared",
            workspaceId,
            agentId: "shared-1",
            activeLeafId: null,
          },
        ],
        agent: [
          {
            id: "shared-1",
            workspaceId: null,
            organizationId: orgId,
            providerId: "p1",
            modelId: "m1",
          },
        ],
        attachment: [
          {
            id: "att-shared",
            workspaceId,
            resourceType: "agent",
            resourceId: "shared-1",
          },
        ],
      });
      mockPrepareTurn.mockResolvedValue(validTurn);

      const detach = await app.request(
        `/organizations/${orgId}/workspaces/${workspaceId}/attachments/agent/shared-1`,
        { method: "DELETE" },
      );
      expect(detach.status).toBe(200);

      const refused = await app.request(`${baseUrl}/chat-shared/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          message: hello,
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });
      expect(refused.status).toBe(409);
      expect(await refused.json()).toEqual({
        error: "This Session's Agent is no longer attached to this Workspace",
      });
      expect(mockPrepareTurn).not.toHaveBeenCalled();

      const read = await app.request(`${baseUrl}/chat-shared`);
      expect(read.status).toBe(200);
      expect(await read.json()).toMatchObject({
        id: "chat-shared",
        readOnlyReason: "agent_detached",
      });

      const reattach = await app.request(
        `/organizations/${orgId}/workspaces/${workspaceId}/attachments`,
        {
          method: "POST",
          body: JSON.stringify({
            resourceType: "agent",
            resourceId: "shared-1",
          }),
          headers: { "Content-Type": "application/json" },
        },
      );
      expect(reattach.status).toBe(201);
      expect(
        fake.tables.attachment.some(
          (row) =>
            row.resourceId === "shared-1" && row.workspaceId === workspaceId,
        ),
      ).toBe(true);

      const resumed = await app.request(`${baseUrl}/chat-shared/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          message: hello,
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });
      expect(resumed.status).toBe(200);
      expect(mockPrepareTurn.mock.calls[0]?.[0]).toMatchObject({
        request: { agentId: "shared-1" },
      });
    });

    it("refuses a new Session's first turn without an Agent, saying an Agent is required, and stores nothing", async () => {
      mockSession();
      const fake = seedTenant({
        agent_session: [],
        agent_session_message: [],
      });

      const res = await app.request(`${baseUrl}/chat-1/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          message: hello,
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(400);
      expect(JSON.stringify(await res.json())).toMatch(
        /An Agent is required to send a turn/,
      );
      expect(mockPrepareTurn).not.toHaveBeenCalled();
      expect(fake.tables.agent_session).toEqual([]);
      expect(fake.tables.agent_session_message).toEqual([]);
    });

    it("refuses to continue a Session with no Agent", async () => {
      mockSession();
      seedTenant({
        agent_session: [{ id: "chat-null", workspaceId }],
      });

      const res = await app.request(`${baseUrl}/chat-null/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          agentId: "agent-1",
          message: hello,
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error: "This Session has no Agent and cannot be continued",
      });
      expect(mockPrepareTurn).not.toHaveBeenCalled();
    });

    it("should start a session stream", async () => {
      mockSession({
        id: "user-1",
        name: "Test User",
        email: "test@example.com",
      });
      seedTenant();
      mockPrepareTurn.mockResolvedValue(validTurn);

      const res = await app.request(`${baseUrl}/chat-1/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          agentId: "agent-1",
          message: hello,
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(200);
      expect(await res.text()).toBe("stream");
    });

    it("maps a NotFoundError from prepareTurn to 404 via the central onError seam", async () => {
      mockSession();
      seedTenant();
      mockPrepareTurn.mockRejectedValue(
        new NotFoundError("Agent 'agent-1' not found"),
      );

      const res = await app.request(`${baseUrl}/chat-2/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          agentId: "agent-1",
          message: hello,
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({
        error: "Agent 'agent-1' not found",
      });
    });

    it("maps a ValidationError from prepareTurn to 400 via the central onError seam", async () => {
      mockSession();
      seedTenant();
      mockPrepareTurn.mockRejectedValue(
        new ValidationError("Model id 'bogus' not enabled for provider 'p1'"),
      );

      const res = await app.request(`${baseUrl}/chat-3/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          agentId: "agent-1",
          message: hello,
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: "Model id 'bogus' not enabled for provider 'p1'",
      });
    });

    it("maps a FileValidationError from the file gate to 400 with the offending files", async () => {
      mockSession();
      seedTenant();

      const fileError = new FileValidationError([
        { file: "scan.pdf", reason: "unextractable" },
      ]);
      mockValidateTurnAttachments.mockRejectedValue(fileError);

      const res = await app.request(`${baseUrl}/chat-4/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          agentId: "agent-1",
          message: hello,
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: fileError.message,
        files: ["scan.pdf"],
      });
    });

    it("re-takes and forwards a freshly resolved Memories snapshot on a stale pin (ADR-0020)", async () => {
      mockSession({
        id: "user-1",
        name: "Test User",
        email: "test@example.com",
      });
      seedTenant();

      vi.mocked(resolveMemoryPin).mockReturnValue({ reuse: false });
      const fresh: MemorySnapshot = {
        facts: [{ id: "fact-1", text: "Likes coffee." }],
        recaps: [],
      };
      vi.mocked(retrieveMemorySnapshot).mockResolvedValue(fresh);
      mockPrepareTurn.mockResolvedValue(validTurn);

      await app.request(`${baseUrl}/chat-a/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          agentId: "agent-1",
          message: hello,
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });

      const inputArg = mockPrepareTurn.mock.calls[0][0] as {
        memorySnapshot?: string;
      };
      expect(inputArg.memorySnapshot).toBe(serializeMemorySnapshot(fresh));
      expect(retrieveMemorySnapshot).toHaveBeenCalledWith({
        agentId: "agent-1",
        workspaceId: "ws-1",
        excludeAgentSessionId: "chat-a",
      });
    });

    it("reuses the pinned snapshot when the Session has not idled past the horizon (ADR-0020)", async () => {
      mockSession({
        id: "user-1",
        name: "Test User",
        email: "test@example.com",
      });
      const pinned = serializeMemorySnapshot({
        facts: [{ id: "fact-1", text: "Likes coffee." }],
        recaps: [],
      });
      seedTenant({
        agent_session: [
          {
            id: "chat-b",
            workspaceId,
            agentId: "agent-1",
            memorySnapshot: pinned,
            lastTurnAt: new Date(),
          },
        ],
        agent: [
          {
            id: "agent-1",
            workspaceId,
            organizationId: null,
            providerId: "p1",
            modelId: "m1",
          },
        ],
      });

      vi.mocked(resolveMemoryPin).mockReturnValue({
        reuse: true,
        snapshot: pinned,
      });

      mockPrepareTurn.mockResolvedValue(validTurn);

      await app.request(`${baseUrl}/chat-b/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          agentId: "agent-1",
          message: hello,
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });

      const inputArg = mockPrepareTurn.mock.calls[0][0] as {
        memorySnapshot?: string;
      };
      expect(inputArg.memorySnapshot).toBe(pinned);
      expect(retrieveMemorySnapshot).not.toHaveBeenCalled();
    });

    it("seeds a loadSkill pair for a message that opens with a slash command", async () => {
      mockSession();
      seedTenant({
        agent: [
          {
            id: "agent-1",
            workspaceId,
            organizationId: null,
            skillIds: ["skill-1"],
            toolSetIds: [],
          },
        ],
        skill: [
          {
            id: "skill-1",
            workspaceId,
            organizationId: null,
            name: "blog-post",
            body: "Write a blog post.",
            disableModelInvocation: true,
          },
        ],
      });
      mockPrepareTurn.mockResolvedValue(validTurn);

      const res = await app.request(`${baseUrl}/chat-cmd/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          agentId: "agent-1",
          message: {
            id: "u1",
            role: "user",
            parts: [{ type: "text", text: "/blog-post about otters" }],
          },
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(200);

      const inputArg = mockPrepareTurn.mock.calls[0][0] as {
        messages: Array<{
          role: string;
          parts: Array<Record<string, unknown>>;
        }>;
      };
      expect(inputArg.messages).toHaveLength(2);
      expect(inputArg.messages[0].parts[0]).toEqual({
        type: "text",
        text: "/blog-post about otters",
      });
      expect(inputArg.messages[1].role).toBe("assistant");
      expect(inputArg.messages[1].parts[0]).toMatchObject({
        type: "tool-loadSkill",
        state: "output-available",
        input: { name: "blog-post" },
        output: { name: "blog-post", body: "Write a blog post." },
      });
    });

    it("sends an unresolvable command as ordinary text", async () => {
      mockSession();
      seedTenant({
        agent: [
          {
            id: "agent-1",
            workspaceId,
            organizationId: null,
            skillIds: ["skill-1"],
            toolSetIds: [],
          },
        ],
      });
      mockPrepareTurn.mockResolvedValue(validTurn);

      const res = await app.request(`${baseUrl}/chat-typo/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          agentId: "agent-1",
          message: {
            id: "u1",
            role: "user",
            parts: [{ type: "text", text: "/usr/bin/env is broken" }],
          },
          parentId: null,
        }),
        headers: { "Content-Type": "application/json" },
      });

      expect(res.status).toBe(200);
      const inputArg = mockPrepareTurn.mock.calls[0][0] as {
        messages: unknown[];
      };
      expect(inputArg.messages).toHaveLength(1);
    });
  });

  describe("DELETE /:agentSessionId", () => {
    it("should delete session", async () => {
      mockSession();
      const fake = seedTenant({
        agent_session: [{ id: "chat-1", workspaceId }],
      });

      const res = await app.request(`${baseUrl}/chat-1`, {
        method: "DELETE",
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        message: "Session deleted",
      });
      expect(fake.tables.agent_session).toEqual([]);
    });

    it("takes the Workspace lock as the acting User", async () => {
      mockSession();
      seedTenant({
        agent_session: [{ id: "chat-1", workspaceId }],
      });

      const res = await app.request(`${baseUrl}/chat-1`, {
        method: "DELETE",
      });
      expect(res.status).toBe(200);
      expect(vi.mocked(lockWorkspace)).toHaveBeenCalledWith(
        expect.anything(),
        workspaceId,
        "user-1",
      );
    });

    it("404s and keeps the Session when the Owner changes before the lock is taken", async () => {
      mockSession();
      const fake = seedTenant(
        {
          agent_session: [{ id: "chat-1", workspaceId }],
        },
        "user-1",
        {
          // why: the lock re-reads the Workspace under FOR UPDATE, after middleware checked the Owner
          onQuery: (query) => {
            if (
              query.kind === "select" &&
              query.table === "workspace" &&
              query.lock === "update"
            ) {
              throw new NotFoundError("Workspace not found");
            }
          },
        },
      );

      const res = await app.request(`${baseUrl}/chat-1`, {
        method: "DELETE",
      });

      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Workspace not found" });
      expect(fake.tables.agent_session).toHaveLength(1);
    });

    it("lets an Org Admin list Sessions but not delete them", async () => {
      mockSession({ id: "admin-1" });
      const fake = seedTenant(
        {
          organization_member: [
            {
              id: "m1",
              userId: "admin-1",
              organizationId: "org-1",
              role: "admin",
            },
          ],
          agent_session: [{ id: "chat-1", workspaceId, agentId: "agent-1" }],
        },
        "user-2",
      );

      const list = await app.request(`${baseUrl}?agentId=agent-1`);
      expect(list.status).toBe(200);
      const body = (await list.json()) as { results: { id: string }[] };
      expect(body.results.map((row) => row.id)).toEqual(["chat-1"]);

      const remove = await app.request(`${baseUrl}/chat-1`, {
        method: "DELETE",
      });
      expect(remove.status).toBe(403);
      expect(await remove.json()).toEqual({
        error: "Only the workspace owner can perform this action",
      });
      expect(fake.tables.agent_session.map((row) => row.id)).toEqual([
        "chat-1",
      ]);
    });

    it("409s while a run is in flight, leaving the Session in place", async () => {
      mockSession();
      const fake = seedTenant({
        agent_session: [
          {
            id: "chat-1",
            workspaceId,
            status: "running",
            runHeartbeatAt: new Date(),
          },
        ],
      });

      const res = await app.request(`${baseUrl}/chat-1`, {
        method: "DELETE",
      });

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error: "A reply is still being written in this Session",
      });
      expect(fake.tables.agent_session.map((row) => row.id)).toEqual([
        "chat-1",
      ]);
    });

    it("deletes a Session whose run heartbeat has gone stale", async () => {
      mockSession();
      const fake = seedTenant({
        agent_session: [
          {
            id: "chat-1",
            workspaceId,
            status: "running",
            runHeartbeatAt: new Date(Date.now() - 61_000),
          },
        ],
      });

      const res = await app.request(`${baseUrl}/chat-1`, {
        method: "DELETE",
      });

      expect(res.status).toBe(200);
      expect(fake.tables.agent_session).toEqual([]);
    });

    describe("stored files", () => {
      useTempDiskStorage();

      const orphan = "org-1/ws-1/chat-1/u1-edited/0-aaaaaaaa.png";
      const deleted = "org-1/ws-1/chat-1/u2/0-cccccccc.png";
      const sibling = "org-1/ws-1/chat-10/msg-1/0-bbbbbbbb.png";
      const withFile = (key: string) => [
        { type: "file", mediaType: "image/png", url: `storage://${key}` },
      ];

      const seed = (options?: FakeDbOptions) =>
        seedDb(
          {
            organization_member: [
              {
                id: "m1",
                userId: "user-1",
                organizationId: orgId,
                role: "member",
              },
            ],
            workspace: [
              { id: workspaceId, organizationId: orgId, ownerId: "user-1" },
            ],
            agent_session: [
              { id: "chat-1", workspaceId, activeLeafId: "u1" },
              { id: "chat-10", workspaceId, activeLeafId: null },
            ],
            agent_session_message: [
              {
                agentSessionId: "chat-1",
                id: "u1",
                parentId: null,
                role: "user",
              },
              {
                agentSessionId: "chat-1",
                id: "u1-edited",
                parentId: null,
                role: "user",
                parts: withFile(orphan),
              },
              {
                agentSessionId: "chat-1",
                id: "u2",
                parentId: "u1",
                role: "user",
                parts: withFile(deleted),
                deletedAt: new Date(),
              },
            ],
          },
          options,
        );

      it("removes everything under the Session's prefix and nothing under a sibling's", async () => {
        mockSession();
        const fake = seed();
        await putStoredFiles([orphan, deleted, sibling]);

        const res = await app.request(`${baseUrl}/chat-1`, {
          method: "DELETE",
        });

        expect(res.status).toBe(200);
        expect(fake.tables.agent_session.map((row) => row.id)).toEqual([
          "chat-10",
        ]);
        expect(await isStored(orphan)).toBe(false);
        expect(await isStored(deleted)).toBe(false);
        expect(await isStored(sibling)).toBe(true);
      });

      it("leaves storage untouched while a run is in flight", async () => {
        mockSession();
        const fake = seed();
        Object.assign(fake.tables.agent_session[0], {
          status: "running",
          runHeartbeatAt: new Date(),
        });
        await putStoredFiles([orphan]);

        const res = await app.request(`${baseUrl}/chat-1`, {
          method: "DELETE",
        });

        expect(res.status).toBe(409);
        expect(fake.tables.agent_session.map((row) => row.id)).toEqual([
          "chat-1",
          "chat-10",
        ]);
        expect(await isStored(orphan)).toBe(true);
      });

      it("leaves storage untouched when the row delete fails", async () => {
        mockSession();
        seed({
          onQuery: (query) => {
            if (query.kind === "delete") throw dbError("08006", "db down");
          },
        });
        await putStoredFiles([orphan]);

        const res = await app.request(`${baseUrl}/chat-1`, {
          method: "DELETE",
        });

        expect(res.status).toBe(500);
        expect(await isStored(orphan)).toBe(true);
      });

      it("still succeeds, and logs, when storage fails after the row delete", async () => {
        mockSession();
        const fake = seed();
        vi.spyOn(getStorage(), "deletePrefix").mockRejectedValue(
          new Error("storage down"),
        );

        const res = await app.request(`${baseUrl}/chat-1`, {
          method: "DELETE",
        });

        expect(res.status).toBe(200);
        expect(fake.tables.agent_session.map((row) => row.id)).toEqual([
          "chat-10",
        ]);
        expect(mockLogger.error).toHaveBeenCalledWith(
          expect.objectContaining({ prefix: "org-1/ws-1/chat-1/" }),
          "Failed to delete files from storage",
        );
      });
    });
  });

  describe("POST /:agentSessionId/cancel", () => {
    it("returns 200 when cancelling an existing session (idempotent on inactive runs)", async () => {
      mockSession();
      seedTenant({
        agent_session: [{ id: "chat-1", workspaceId }],
      });

      const res = await app.request(`${baseUrl}/chat-1/cancel`, {
        method: "POST",
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.message).toMatch(/cancel/i);
      expect(mockCancelRun).toHaveBeenCalledWith("chat-1", { workspaceId });
    });

    it("returns 200 when called twice (idempotent)", async () => {
      for (let i = 0; i < 2; i++) {
        mockSession();
        seedTenant({
          agent_session: [{ id: "chat-1", workspaceId }],
        });

        const res = await app.request(`${baseUrl}/chat-1/cancel`, {
          method: "POST",
        });
        expect(res.status).toBe(200);
      }
    });

    it("returns 404 when the session does not belong to the workspace", async () => {
      mockSession();
      seedTenant({
        agent_session: [{ id: "chat-other", workspaceId: "ws-2" }],
      });

      const res = await app.request(`${baseUrl}/chat-other/cancel`, {
        method: "POST",
      });
      expect(res.status).toBe(404);
    });

    it("returns 401 without a session", async () => {
      mockNoSession();
      const res = await app.request(`${baseUrl}/chat-1/cancel`, {
        method: "POST",
      });
      expect(res.status).toBe(401);
    });
  });

  describe("the server-owned Transcript (ADR-0026)", () => {
    const validTurn = {
      stream: { model: {}, tools: {}, system: "", messages: [], maxSteps: 1 },
      resolved: { agentId: "agent-1", providerId: "p1", modelId: "m1" },
      dispose: vi.fn().mockResolvedValue(undefined),
    };

    const startsTurn = () => {
      mockPrepareTurn.mockResolvedValue(validTurn);
    };

    const post = async (body: Record<string, unknown>) => {
      const res = await app.request(`${baseUrl}/chat-1/turns`, {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit",
          agentId: "agent-1",
          ...body,
        }),
        headers: { "Content-Type": "application/json" },
      });
      await vi.waitFor(() => expect(runRegistry.has("chat-1")).toBe(false));
      return res;
    };

    const deleteMessage = (id: string) =>
      app.request(`${baseUrl}/chat-1/messages/${id}`, { method: "DELETE" });

    const message = (id: string, text = id) => ({
      id,
      role: "user",
      parts: [{ type: "text", text }],
    });

    const historyIds = () =>
      (
        mockPrepareTurn.mock.calls.at(-1)![0] as {
          messages: { id: string }[];
        }
      ).messages.map((m) => m.id);

    const seedAgentSession = (leaf = "a2") =>
      seedTenant({
        agent_session: [
          {
            id: "chat-1",
            workspaceId,
            agentId: "agent-1",
            activeLeafId: leaf,
            runHeartbeatAt: new Date(),
          },
        ],
        agent_session_message: [
          stored("u1", null, "user", 1),
          stored("a1", "u1", "assistant", 2),
          stored("u2", "a1", "user", 3),
          stored("a2", "u2", "assistant", 4),
        ],
        agent: [
          {
            id: "agent-1",
            workspaceId,
            organizationId: null,
            providerId: "p1",
            modelId: "m1",
          },
        ],
      });

    const rowOf = (fake: ReturnType<typeof seedDb>, id: string) =>
      fake.tables.agent_session_message.find((row) => row.id === id);

    describe("a run lost with its instance", () => {
      const t0 = new Date("2026-08-30T12:00:00.000Z");
      const at = (seconds: number) => new Date(t0.getTime() + seconds * 1000);

      beforeEach(() => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(t0);
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      const seedOrphan = () => {
        const fake = seedAgentSession();
        Object.assign(fake.tables.agent_session[0], {
          status: "running",
          lastTurnAt: t0,
          runHeartbeatAt: t0,
          updatedAt: t0,
        });
        return fake;
      };

      it("409s a turn while the run's heartbeat is fresh", async () => {
        mockSession();
        const fake = seedOrphan();
        vi.setSystemTime(at(45));

        const res = await post({ message: message("u3"), parentId: "a2" });

        expect(res.status).toBe(409);
        expect(fake.tables.agent_session_message).toHaveLength(4);
        expect(mockPrepareTurn).not.toHaveBeenCalled();
      });

      it("takes the Session once the heartbeat is a minute old", async () => {
        mockSession();
        const fake = seedOrphan();
        vi.setSystemTime(at(61));
        startsTurn();

        const res = await post({ message: message("u3"), parentId: "a2" });

        expect(res.status).toBe(200);
        expect(rowOf(fake, "u3")).toMatchObject({ parentId: "a2" });
        expect(fake.tables.agent_session[0].runHeartbeatAt).toEqual(at(61));
      });

      it("refuses a delete or a switch while the heartbeat is fresh, and not after", async () => {
        mockSession();
        const fake = seedOrphan();
        vi.setSystemTime(at(45));

        expect((await deleteMessage("u2")).status).toBe(409);

        vi.setSystemTime(at(61));
        expect((await deleteMessage("u2")).status).toBe(200);
        expect(rowOf(fake, "u2")?.deletedAt).not.toBeNull();
      });

      it("ends on Stop: the cancel reaches no run, and the sweep fails the Session", async () => {
        mockSession();
        const fake = seedOrphan();

        const stop = await app.request(`${baseUrl}/chat-1/cancel`, {
          method: "POST",
        });
        expect(stop.status).toBe(200);
        await recoverStuckAgentSessions();
        expect(fake.tables.agent_session[0].status).toBe("running");

        vi.setSystemTime(at(61));
        await recoverStuckAgentSessions();

        expect(fake.tables.agent_session[0].status).toBe("failed");
      });
    });

    describe("POST /", () => {
      describe("the Owner's turn and the Owner's Memories", () => {
        const memoryInput = () =>
          mockPrepareTurn.mock.calls.at(-1)![0] as {
            includeMemories?: boolean;
          };

        it("includes them in a Session started in the UI", async () => {
          mockSession();
          seedAgentSession();
          startsTurn();

          const res = await post({ message: message("u3"), parentId: "a2" });

          expect(res.status).toBe(200);
          expect(retrieveMemorySnapshot).toHaveBeenCalled();
          expect(memoryInput()).toMatchObject({
            includeMemories: true,
          });
        });

        it("gets current Memories on a Turn a minute after one with Memory off, which clears the stored snapshot", async () => {
          vi.useFakeTimers({ toFake: ["Date"] });
          const t0 = new Date("2026-08-30T12:00:00.000Z");
          vi.setSystemTime(t0);
          const fresh: MemorySnapshot = {
            facts: [{ id: "fact-current", text: "Current fact" }],
            recaps: [],
          };
          vi.mocked(retrieveMemorySnapshot).mockResolvedValue(fresh);
          mockSession();
          const fake = seedAgentSession();
          Object.assign(fake.tables.agent_session[0], {
            memorySnapshot: "old-snapshot",
            lastTurnAt: t0,
            runHeartbeatAt: t0,
          });
          fake.tables.workspace[0].memoryExtractionProviderId = null;
          startsTurn();

          const first = await post({ message: message("u3"), parentId: "a2" });

          expect(first.status).toBe(200);
          expect(mockPrepareTurn.mock.calls[0][0]).toMatchObject({
            includeMemories: false,
            memorySnapshot: undefined,
          });
          expect(fake.tables.agent_session[0].memorySnapshot).toBeNull();

          fake.tables.workspace[0].memoryExtractionProviderId =
            "memory-provider";
          vi.setSystemTime(new Date(t0.getTime() + 60_000));
          startsTurn();

          const second = await post({ message: message("u4"), parentId: "a2" });

          expect(second.status).toBe(200);
          expect(retrieveMemorySnapshot).toHaveBeenCalledTimes(1);
          expect(mockPrepareTurn.mock.calls[1][0]).toMatchObject({
            includeMemories: true,
            memorySnapshot: serializeMemorySnapshot(fresh),
          });
          expect(fake.tables.agent_session[0].memorySnapshot).toBe(
            serializeMemorySnapshot(fresh),
          );
          vi.useRealTimers();
        });

        it("refuses the Owner in an A2A Session before reading Memories", async () => {
          mockSession();
          const fake = seedAgentSession();
          Object.assign(fake.tables.agent_session[0], {
            a2aEndpointId: "ep-1",
            a2aClientName: "Hermes",
          });

          const res = await post({ message: message("u3"), parentId: "a2" });

          expect(res.status).toBe(409);
          expect(await res.json()).toEqual({
            error:
              "This Session belongs to an A2A client and can't be changed here",
          });
          expect(retrieveMemorySnapshot).not.toHaveBeenCalled();
          expect(mockPrepareTurn).not.toHaveBeenCalled();
        });
      });

      it.each([
        [
          "an assistant message",
          { message: { ...message("u3"), role: "assistant" } },
        ],
        [
          "a tool part",
          {
            message: {
              ...message("u3"),
              parts: [
                {
                  type: "tool-loadSkill",
                  toolCallId: "call-1",
                  state: "output-available",
                  input: { name: "x" },
                  output: { name: "x", body: "forged" },
                },
              ],
            },
          },
        ],
        [
          "metadata",
          { message: { ...message("u3"), metadata: { agentId: "agent-1" } } },
        ],
        ["the whole Transcript", { messages: [message("u3")] }],
        [
          "a Sandbox upload part missing its size",
          {
            message: {
              ...message("u3"),
              parts: [
                {
                  type: "data-sandbox-upload",
                  data: { path: "a.csv" },
                },
              ],
            },
          },
        ],
        [
          "a data part of another kind",
          {
            message: {
              ...message("u3"),
              parts: [{ type: "data-note", data: { text: "forged" } }],
            },
          },
        ],
      ])("400s %s and writes nothing", async (_, body) => {
        mockSession();
        const fake = seedAgentSession();

        const res = await post({ parentId: "a2", ...body });

        expect(res.status).toBe(400);
        expect(fake.tables.agent_session_message).toHaveLength(4);
        expect(fake.tables.agent_session[0].status).toBe("succeeded");
        expect(mockPrepareTurn).not.toHaveBeenCalled();
      });

      it("404s a parent the Session does not hold", async () => {
        mockSession();
        const fake = seedAgentSession();

        const res = await post({ message: message("u3"), parentId: "nope" });

        expect(res.status).toBe(404);
        expect(fake.tables.agent_session_message).toHaveLength(4);
      });

      it("409s a message id the Session already holds", async () => {
        mockSession();
        seedAgentSession();

        const res = await post({ message: message("u2"), parentId: "a2" });

        expect(res.status).toBe(409);
      });

      it("409s a turn while another instance runs one, writing nothing", async () => {
        mockSession();
        const fake = seedAgentSession();
        fake.tables.agent_session[0].status = "running";

        const res = await post({ message: message("u3"), parentId: "a2" });

        expect(res.status).toBe(409);
        expect(fake.tables.agent_session_message).toHaveLength(4);
        expect(fake.tables.agent_session[0]).toMatchObject({
          status: "running",
          activeLeafId: "a2",
        });
        expect(mockPrepareTurn).not.toHaveBeenCalled();
      });

      it.each([
        ["a user message", "u2", () => {}],
        [
          "a deleted reply",
          "a2",
          (fake: ReturnType<typeof seedDb>) => {
            rowOf(fake, "a2")!.deletedAt = new Date();
          },
        ],
        [
          "a reply whose message was deleted",
          "a2",
          (fake: ReturnType<typeof seedDb>) => {
            rowOf(fake, "u2")!.deletedAt = new Date();
          },
        ],
      ])("409s a regenerate of %s", async (_, messageId, shape) => {
        mockSession();
        shape(seedAgentSession());

        const res = await post({ trigger: "regenerate-message", messageId });

        expect(res.status).toBe(409);
      });

      it("stores a Sandbox upload part with the message it came in", async () => {
        mockSession();
        const fake = seedAgentSession();
        startsTurn();
        const upload = {
          type: "data-sandbox-upload",
          data: { path: "data.csv", size: 1200 },
        };

        const res = await post({
          message: {
            ...message("u3"),
            parts: [upload, message("u3").parts[0]],
          },
          parentId: "a2",
        });

        expect(res.status).toBe(200);
        expect(rowOf(fake, "u3")?.parts).toContainEqual(upload);
      });

      it("keeps the edited message and everything under it", async () => {
        mockSession();
        const fake = seedAgentSession();
        startsTurn();

        const res = await post({ message: message("u2-edit"), parentId: "a1" });

        expect(res.status).toBe(200);
        expect(historyIds()).toEqual(["u1", "a1", "u2-edit"]);
        expect(fake.tables.agent_session_message.map((row) => row.id)).toEqual([
          "u1",
          "a1",
          "u2",
          "a2",
          "u2-edit",
        ]);
        expect(rowOf(fake, "u2-edit")?.parentId).toBe("a1");
        expect(fake.tables.agent_session[0].activeLeafId).toBe("u2-edit");
      });

      it("keeps the regenerated reply and runs from its parent", async () => {
        mockSession();
        const fake = seedAgentSession();
        startsTurn();

        const res = await post({
          trigger: "regenerate-message",
          messageId: "a2",
        });

        expect(res.status).toBe(200);
        expect(historyIds()).toEqual(["u1", "a1", "u2"]);
        expect(rowOf(fake, "a2")).toMatchObject({ deletedAt: null });
        expect(fake.tables.agent_session[0].activeLeafId).toBe("a2");
      });

      it("stores a stale tab's message as an Alternative on the path it held", async () => {
        mockSession();
        const fake = seedAgentSession();
        startsTurn();

        const res = await post({ message: message("u2-tab2"), parentId: "a1" });

        expect(res.status).toBe(200);
        expect(historyIds()).toEqual(["u1", "a1", "u2-tab2"]);
        expect(rowOf(fake, "u2")).toMatchObject({ deletedAt: null });
        expect(rowOf(fake, "a2")).toMatchObject({ deletedAt: null });
        expect(rowOf(fake, "u2-tab2")?.parentId).toBe("a1");
      });

      it("stores it there even when that path's last message was deleted in the other tab", async () => {
        mockSession();
        const fake = seedAgentSession();
        expect((await deleteMessage("a2")).status).toBe(200);
        startsTurn();

        const res = await post({ message: message("u3"), parentId: "a2" });

        expect(res.status).toBe(200);
        expect(historyIds()).toEqual(["u1", "a1", "u2", "u3"]);
        expect(rowOf(fake, "u3")?.parentId).toBe("a2");
        expect(fake.tables.agent_session_message).toHaveLength(5);
      });

      it("seeds the Skill again when regenerating a reply to a /skill message", async () => {
        mockSession();
        seedTenant({
          agent_session: [
            {
              id: "chat-1",
              workspaceId,
              activeLeafId: "a1",
              agentId: "agent-1",
            },
          ],
          agent_session_message: [
            stored("u1", null, "user", 1, {
              parts: [{ type: "text", text: "/blog-post about otters" }],
            }),
            stored("a1", "u1", "assistant", 2),
          ],
          agent: [
            {
              id: "agent-1",
              workspaceId,
              organizationId: null,
              skillIds: ["skill-1"],
              toolSetIds: [],
              subAgentIds: [],
            },
          ],
          skill: [
            {
              id: "skill-1",
              workspaceId,
              organizationId: null,
              name: "blog-post",
              body: "Write a blog post.",
            },
          ],
        });
        startsTurn();

        const res = await post({
          trigger: "regenerate-message",
          messageId: "a1",
        });

        expect(res.status).toBe(200);
        const history = (
          mockPrepareTurn.mock.calls[0][0] as {
            messages: { id: string; role: string; parts: unknown[] }[];
          }
        ).messages;
        expect(history.map((m) => m.role)).toEqual(["user", "assistant"]);
        expect(history[1].id).not.toBe("a1");
        expect(history[1].parts[0]).toMatchObject({
          type: "tool-loadSkill",
          output: { name: "blog-post", body: "Write a blog post." },
        });
      });
    });

    describe("answering a reply's tool approvals", () => {
      const asked = {
        type: "tool-wipe",
        toolCallId: "tc1",
        state: "approval-requested",
        input: { path: "/data" },
        approval: { id: "ap1", requestReason: "Looks risky." },
      };

      const seedWaiting = (owner?: string) => {
        const fake = seedAgentSession();
        rowOf(fake, "a2")!.parts = [{ type: "text", text: "a2" }, asked];
        if (owner) fake.tables.workspace[0].ownerId = owner;
        return fake;
      };

      const respond = (approved = true, approvalId = "ap1") =>
        post({
          trigger: "respond-to-approvals",
          messageId: "a2",
          responses: [{ approvalId, approved }],
        });

      it("writes the answer onto the stored part and continues the same reply", async () => {
        mockSession();
        const fake = seedWaiting();
        startsTurn();

        const res = await respond(false);

        expect(res.status).toBe(200);
        expect(historyIds()).toEqual(["u1", "a1", "u2", "a2"]);
        expect(fake.tables.agent_session_message).toHaveLength(4);
        expect(rowOf(fake, "a2")?.parts).toContainEqual({
          ...asked,
          state: "approval-responded",
          approval: {
            ...asked.approval,
            approved: false,
            reason: "The User denied this call.",
          },
        });
        expect(fake.tables.agent_session[0].activeLeafId).toBe("a2");
      });

      it.each([
        ["an unknown approval", () => respond(true, "ap9")],
        [
          "a reply that is not the Active leaf",
          () =>
            post({
              trigger: "respond-to-approvals",
              messageId: "a1",
              responses: [{ approvalId: "ap1", approved: true }],
            }),
        ],
      ])("409s %s", async (_, send) => {
        mockSession();
        seedWaiting();

        expect((await send()).status).toBe(409);
        expect(mockPrepareTurn).not.toHaveBeenCalled();
      });

      it("409s while the Session is running, leaving the approval waiting", async () => {
        mockSession();
        const fake = seedWaiting();
        fake.tables.agent_session[0].status = "running";

        expect((await respond()).status).toBe(409);
        expect(rowOf(fake, "a2")?.parts).toContainEqual(asked);
      });

      it("403s anyone but the Workspace Owner", async () => {
        mockSession();
        const fake = seedWaiting("user-2");

        expect((await respond()).status).toBe(403);
        expect(rowOf(fake, "a2")?.parts).toContainEqual(asked);
      });

      it("denies the approval when a new message is sent instead", async () => {
        mockSession();
        const fake = seedWaiting();
        startsTurn();

        const res = await post({ message: message("u3"), parentId: "a2" });

        expect(res.status).toBe(200);
        expect(rowOf(fake, "a2")?.parts).toContainEqual({
          ...asked,
          state: "approval-responded",
          approval: {
            ...asked.approval,
            approved: false,
            reason:
              "The User sent a new message instead of answering this approval request, so the call was not run.",
          },
        });
      });
    });

    describe("DELETE /:agentSessionId/messages/:messageId", () => {
      it("takes the message out of the Session for good, with no further send", async () => {
        mockSession();
        seedAgentSession();

        const res = await deleteMessage("u2");

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ message: "Message deleted" });
        const reloaded = (await (
          await app.request(`${baseUrl}/chat-1`)
        ).json()) as { messages: { id: string }[] };
        expect(reloaded.messages.map((m) => m.id)).toEqual(["u1", "a1", "a2"]);
      });

      it("leaves it out of what the next turn sends the model", async () => {
        mockSession();
        seedAgentSession();
        await deleteMessage("u2");
        startsTurn();

        await post({ message: message("u3"), parentId: "a2" });

        expect(historyIds()).toEqual(["u1", "a1", "a2", "u3"]);
      });

      it("is idempotent", async () => {
        mockSession();
        seedAgentSession();

        expect((await deleteMessage("u2")).status).toBe(200);
        expect((await deleteMessage("u2")).status).toBe(200);
      });

      it("404s a message the Session does not hold", async () => {
        mockSession();
        seedAgentSession();

        expect((await deleteMessage("nope")).status).toBe(404);
      });

      it("409s while a run is in flight", async () => {
        mockSession();
        const fake = seedAgentSession();
        fake.tables.agent_session[0].status = "running";

        expect((await deleteMessage("u2")).status).toBe(409);
        expect(rowOf(fake, "u2")?.deletedAt).toBeNull();
      });

      it("is refused to anyone but the Workspace Owner", async () => {
        mockSession();
        const fake = seedTenant(
          {
            agent_session: [{ id: "chat-1", workspaceId, activeLeafId: "u1" }],
            agent_session_message: [stored("u1", null, "user", 1)],
          },
          "user-2",
        );

        expect((await deleteMessage("u1")).status).toBe(403);
        expect(rowOf(fake, "u1")?.deletedAt).toBeNull();
      });
    });

    describe("POST /:agentSessionId/compact", () => {
      const compact = (body: Record<string, unknown> = {}) =>
        app.request(`${baseUrl}/chat-1/compact`, {
          method: "POST",
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
        });

      const seedCompactable = () => {
        const fake = seedAgentSession();
        fake.tables.agent = [
          {
            id: "agent-1",
            workspaceId,
            organizationId: null,
            providerId: "p1",
            modelId: "m1",
          },
        ];
        fake.tables.provider = [
          {
            id: "p1",
            name: "Test",
            organizationId: "org-1",
            providerType: "OpenAI",
            apiKey: "sk-test",
            apiMode: "chat",
            searchSource: "native",
            modelIds: [{ id: "m1", passthroughFileTypes: [] }],
            memoryExtractionModelId: "m1",
          },
        ];
        fake.tables.attachment = [
          ...(Object.hasOwn(fake.tables, "attachment")
            ? fake.tables.attachment
            : []),
          {
            id: "att-provider-p1",
            workspaceId,
            resourceType: "provider",
            resourceId: "p1",
          },
        ];
        fake.tables.agent_session_summary = [];
        return fake;
      };

      const summarises = (text = "The summary.") =>
        vi.mocked(generateText).mockResolvedValue({
          text,
          usage: { inputTokens: 100, outputTokens: 20 },
        } as never);

      it("summarises the whole Active path, steered by the instruction", async () => {
        mockSession();
        const fake = seedCompactable();
        summarises();

        const res = await compact({ instruction: "keep the API decisions" });

        expect(res.status).toBe(201);
        expect(await res.json()).toMatchObject({
          agentSessionId: "chat-1",
          anchorId: "a2",
          coveredIds: ["u1", "a1", "u2", "a2"],
          text: "The summary.",
        });
        expect(
          vi.mocked(generateText).mock.calls.at(-1)![0].instructions,
        ).toContain("keep the API decisions");
        expect(fake.tables.agent_session_summary).toHaveLength(1);
        expect(fake.tables.agent_session_message).toHaveLength(4);
      });

      it("lists the new summary on the Session", async () => {
        mockSession();
        seedCompactable();
        summarises();
        await compact();

        const reloaded = (await (
          await app.request(`${baseUrl}/chat-1`)
        ).json()) as { summaries: { anchorId: string }[] };
        expect(reloaded.summaries.map((s) => s.anchorId)).toEqual(["a2"]);
      });

      it("409s a Session with no Agent to continue", async () => {
        mockSession();
        const fake = seedCompactable();
        fake.tables.agent_session[0].agentId = null;

        expect((await compact()).status).toBe(409);
        expect(fake.tables.agent_session_summary).toHaveLength(0);
      });

      it("409s a Session with no completed turn to summarise", async () => {
        mockSession();
        const fake = seedCompactable();
        fake.tables.agent_session[0].activeLeafId = "u1";

        expect((await compact()).status).toBe(409);
        expect(fake.tables.agent_session_summary).toHaveLength(0);
      });

      it("409s while a run is in flight", async () => {
        mockSession();
        const fake = seedCompactable();
        fake.tables.agent_session[0].status = "running";

        expect((await compact()).status).toBe(409);
        expect(fake.tables.agent_session_summary).toHaveLength(0);
      });

      it("502s when the summary pass fails, writing nothing", async () => {
        mockSession();
        const fake = seedCompactable();
        vi.mocked(generateText).mockImplementationOnce(() =>
          Promise.reject(new Error("boom")),
        );

        expect((await compact()).status).toBe(502);
        expect(fake.tables.agent_session_summary).toHaveLength(0);
      });

      it("is refused to anyone but the Workspace Owner", async () => {
        mockSession();
        seedTenant(
          {
            agent_session: [{ id: "chat-1", workspaceId, activeLeafId: "u1" }],
          },
          "user-2",
        );

        expect((await compact()).status).toBe(403);
      });
    });

    describe("PUT /:agentSessionId/active-leaf", () => {
      const switchTo = (messageId: string) =>
        app.request(`${baseUrl}/chat-1/active-leaf`, {
          method: "PUT",
          body: JSON.stringify({ messageId }),
          headers: { "Content-Type": "application/json" },
        });

      const seedAlternatives = () =>
        seedTenant({
          agent_session: [
            {
              id: "chat-1",
              workspaceId,
              activeLeafId: "a2b",
              runHeartbeatAt: new Date(),
            },
          ],
          agent_session_message: [
            stored("u1", null, "user", 1),
            stored("a1", "u1", "assistant", 2),
            stored("u2", "a1", "user", 3),
            stored("a2", "u2", "assistant", 4),
            stored("u2b", "a1", "user", 5),
            stored("a2b", "u2b", "assistant", 6),
            stored("a2c", "u2", "assistant", 7),
            stored("u3", "a2", "user", 8),
            stored("a3", "u3", "assistant", 9),
          ],
        });

      type Path = { messages: { id: string }[]; tree: unknown[] };
      const ids = (body: unknown) => (body as Path).messages.map((m) => m.id);

      it("lands on the newest message under the one chosen, however deep", async () => {
        mockSession();
        const fake = seedAlternatives();

        const res = await switchTo("u2");

        expect(res.status).toBe(200);
        const body = (await res.json()) as Path;
        expect(ids(body)).toEqual(["u1", "a1", "u2", "a2", "u3", "a3"]);
        expect(body.tree).toHaveLength(9);
        expect(fake.tables.agent_session[0].activeLeafId).toBe("a3");
      });

      it("lands on the message itself when nothing follows it", async () => {
        mockSession();
        seedAlternatives();

        expect(ids(await (await switchTo("a2c")).json())).toEqual([
          "u1",
          "a1",
          "u2",
          "a2c",
        ]);
      });

      it("survives a reload", async () => {
        mockSession();
        seedAlternatives();
        await switchTo("u2");

        const reloaded: unknown = await (
          await app.request(`${baseUrl}/chat-1`)
        ).json();

        expect(ids(reloaded)).toEqual(["u1", "a1", "u2", "a2", "u3", "a3"]);
      });

      it("skips a deleted message when choosing where to land", async () => {
        mockSession();
        const fake = seedAlternatives();
        rowOf(fake, "a3")!.deletedAt = new Date();

        const res = await switchTo("u2");

        expect(ids(await res.json())).toEqual(["u1", "a1", "u2", "a2", "u3"]);
        expect(fake.tables.agent_session[0].activeLeafId).toBe("u3");
      });

      it("reaches a message under a deleted one", async () => {
        mockSession();
        const fake = seedAlternatives();
        rowOf(fake, "u3")!.deletedAt = new Date();

        const res = await switchTo("u2");

        expect(ids(await res.json())).toEqual(["u1", "a1", "u2", "a2", "a3"]);
      });

      it.each([
        ["a message the Session does not hold", "nope", () => {}],
        [
          "a deleted message",
          "u2",
          (fake: ReturnType<typeof seedDb>) => {
            rowOf(fake, "u2")!.deletedAt = new Date();
          },
        ],
      ])("404s %s and leaves the path", async (_, messageId, shape) => {
        mockSession();
        const fake = seedAlternatives();
        shape(fake);

        const res = await switchTo(messageId);

        expect(res.status).toBe(404);
        expect(await res.json()).toHaveProperty("error");
        expect(fake.tables.agent_session[0].activeLeafId).toBe("a2b");
      });

      it("409s while a run is in flight", async () => {
        mockSession();
        const fake = seedAlternatives();
        fake.tables.agent_session[0].status = "running";

        const res = await switchTo("u2");
        expect(res.status).toBe(409);
        expect(await res.json()).toHaveProperty("error");
        expect(fake.tables.agent_session[0].activeLeafId).toBe("a2b");
      });

      it("is refused to anyone but the Workspace Owner", async () => {
        mockSession();
        const fake = seedTenant(
          {
            agent_session: [{ id: "chat-1", workspaceId, activeLeafId: "u1b" }],
            agent_session_message: [
              stored("u1", null, "user", 1),
              stored("u1b", null, "user", 2),
            ],
          },
          "user-2",
        );

        expect((await switchTo("u1")).status).toBe(403);
        expect(fake.tables.agent_session[0].activeLeafId).toBe("u1b");
      });
    });
  });
});
