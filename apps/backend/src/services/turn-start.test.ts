import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockStream,
  mockExistingAgentSession,
  mockAgentLookup,
  mockWorkspaceMemory,
} = vi.hoisted(() => ({
  mockStream: vi.fn(),
  mockExistingAgentSession: vi.fn(),
  mockAgentLookup: vi.fn(),
  mockWorkspaceMemory: vi.fn(),
}));

vi.mock("../index.ts", () => ({
  db: {
    select: vi.fn((selection?: unknown) => {
      return {
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit:
              selection == null ||
              (typeof selection === "object" &&
                "workspaceId" in selection &&
                "archivedAt" in selection)
                ? mockAgentLookup
                : typeof selection === "object" &&
                    "memoryExtractionProviderId" in selection
                  ? mockWorkspaceMemory
                  : mockExistingAgentSession,
            orderBy: vi.fn(() => ({ limit: mockExistingAgentSession })),
          })),
        })),
      };
    }),
  },
}));
vi.mock("../runs/agent-runner.ts", () => ({
  agentRunner: { stream: mockStream },
}));
vi.mock("./agent-session-messages.ts", () => ({
  resolveTurn: vi.fn(() =>
    Promise.resolve({
      messages: [{ id: "m1", role: "user", parts: [] }],
      message: { id: "m1", role: "user", parts: [] },
      parentId: null,
    }),
  ),
}));
vi.mock("./slash-command.ts", () => ({
  seedUserInvokedSkill: vi.fn(({ messages }: { messages: unknown[] }) =>
    Promise.resolve(messages),
  ),
}));
vi.mock("./memory-retrieval.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./memory-retrieval.ts")>()),
  retrieveMemorySnapshot: vi.fn(),
}));

import { startTurn } from "./turn-start.ts";
import { ConflictError } from "../errors.ts";
import {
  retrieveMemorySnapshot,
  serializeMemorySnapshot,
  type MemorySnapshot,
} from "./memory-retrieval.ts";
import type { WorkspaceScope } from "../scope.ts";
import type { RunInput } from "../runs/types.ts";
import { currentRunSource } from "../event-causation.ts";

const freshSnapshot: MemorySnapshot = {
  facts: [{ id: "fact-1", text: "Likes coffee." }],
  recaps: [
    { agentSessionId: "s1", date: "2026-04-29", text: "Talked about plans." },
  ],
};
const freshSnapshotJson = serializeMemorySnapshot(freshSnapshot);

const runInput = () =>
  (mockStream.mock.calls[0][0] as { input: RunInput }).input;

const scope: WorkspaceScope = {
  principal: { kind: "user", userId: "u1", name: "U" },
  orgId: "o1",
  workspaceId: "w1",
  isWorkspaceOwner: true,
};

const start = (includeMemories: boolean, caller: "owner" | "a2a" = "owner") =>
  startTurn({
    scope,
    agentSessionId: "chat-1",
    request: {
      trigger: "submit",
      agentId: "a1",
      message: { id: "m1", role: "user", parts: [] },
      parentId: null,
    },
    includeMemories,
    origin: "http://x",
    caller,
  });

describe("startTurn", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // why: reset, not cleared, so a lookup a test queued and never reached goes too
    mockExistingAgentSession.mockReset().mockResolvedValue([]);
    mockAgentLookup
      .mockReset()
      .mockResolvedValue([{ id: "a1", workspaceId: "w1" }]);
    mockWorkspaceMemory
      .mockReset()
      .mockResolvedValue([{ memoryExtractionProviderId: "p1" }]);
    mockStream.mockResolvedValue(new Response("ok"));
    vi.mocked(retrieveMemorySnapshot).mockResolvedValue(freshSnapshot);
  });

  it("runs the turn with its Session as the ambient run source", async () => {
    let seen: unknown;
    mockStream.mockImplementationOnce(async () => {
      await Promise.resolve();
      seen = currentRunSource();
      return new Response("ok");
    });

    await start(false);

    expect(seen).toEqual({ kind: "agentSession", agentSessionId: "chat-1" });
  });

  it("hands the turn's Agent to the sink before a reply resolves", async () => {
    await start(false);

    const { sink } = mockStream.mock.calls[0][0] as {
      sink: { params: { agentId?: string } };
    };
    expect(sink.params.agentId).toBe("a1");
  });

  it("retrieves and pins Memories when included", async () => {
    await start(true);

    expect(retrieveMemorySnapshot).toHaveBeenCalledWith({
      agentId: "a1",
      workspaceId: "w1",
      excludeAgentSessionId: "chat-1",
    });
    const input = runInput();
    expect(input.memorySnapshot).toBe(freshSnapshotJson);
    expect(input.includeMemories).toBe(true);
  });

  it("skips Memories when Memory is off in the Workspace, leaving any snapshot in place", async () => {
    mockWorkspaceMemory.mockResolvedValueOnce([
      { memoryExtractionProviderId: null },
    ]);

    await start(true);

    expect(retrieveMemorySnapshot).not.toHaveBeenCalled();
    expect(runInput().memorySnapshot).toBeUndefined();
    expect(runInput().includeMemories).toBe(false);
  });

  it("skips Memories retrieval altogether when excluded", async () => {
    await start(false);

    expect(retrieveMemorySnapshot).not.toHaveBeenCalled();
    const input = runInput();
    expect(input.memorySnapshot).toBeUndefined();
    expect(input.includeMemories).toBe(false);
  });

  it("keeps the pinned snapshot when a long previous turn ended recently, even after stored Memories change", async () => {
    const now = Date.now();
    mockExistingAgentSession.mockResolvedValueOnce([
      {
        memorySnapshot: freshSnapshotJson,
        lastTurnAt: new Date(now - 66 * 60 * 1000),
        runHeartbeatAt: new Date(now - 27 * 60 * 1000),
        status: "idle",
        updatedAt: new Date(),
        a2aEndpointId: null,
        agentId: "a1",
      },
    ]);
    await start(true);

    expect(runInput().memorySnapshot).toBe(freshSnapshotJson);
    expect(retrieveMemorySnapshot).not.toHaveBeenCalled();
  });

  it("refuses a turn in a Session whose stored Agent is detached", async () => {
    mockExistingAgentSession.mockResolvedValueOnce([
      {
        a2aEndpointId: null,
        triggerRunId: null,
        agentId: "gone",
      },
    ]);
    mockAgentLookup
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ workspaceId: null, archivedAt: null }]);

    await expect(
      startTurn({
        scope,
        agentSessionId: "chat-1",
        request: {
          trigger: "submit",
          message: { id: "m1", role: "user", parts: [] },
          parentId: null,
        },
        includeMemories: false,
        origin: "http://x",
        caller: "owner",
      }),
    ).rejects.toThrow(
      "This Session's Agent is no longer attached to this Workspace",
    );
    expect(mockStream).not.toHaveBeenCalled();
  });

  it("refuses a turn naming a different Agent than the Session's", async () => {
    mockExistingAgentSession.mockResolvedValueOnce([
      { a2aEndpointId: null, triggerRunId: null, agentId: "a1" },
    ]);

    await expect(
      startTurn({
        scope,
        agentSessionId: "chat-1",
        request: {
          trigger: "submit",
          agentId: "a2",
          message: { id: "m1", role: "user", parts: [] },
          parentId: null,
        },
        includeMemories: false,
        origin: "http://x",
        caller: "owner",
      }),
    ).rejects.toThrow("This Session belongs to another Agent");
    expect(mockStream).not.toHaveBeenCalled();
  });

  it("runs a turn in an existing Session on its own Agent when the request omits one", async () => {
    mockExistingAgentSession.mockResolvedValueOnce([
      { a2aEndpointId: null, triggerRunId: null, agentId: "a1" },
    ]);

    await startTurn({
      scope,
      agentSessionId: "chat-1",
      request: {
        trigger: "submit",
        message: { id: "m1", role: "user", parts: [] },
        parentId: null,
      },
      includeMemories: false,
      origin: "http://x",
      caller: "owner",
    });

    const { sink, input } = mockStream.mock.calls[0][0] as {
      sink: { params: { agentId?: string } };
      input: RunInput;
    };
    expect(sink.params.agentId).toBe("a1");
    expect(input.request.agentId).toBe("a1");
  });

  it("refuses a new Session's first turn without an Agent", async () => {
    await expect(
      startTurn({
        scope,
        agentSessionId: "chat-1",
        request: {
          trigger: "submit",
          message: { id: "m1", role: "user", parts: [] },
          parentId: null,
        },
        includeMemories: false,
        origin: "http://x",
        caller: "owner",
      }),
    ).rejects.toThrow("An Agent is required to send a turn.");
    expect(mockStream).not.toHaveBeenCalled();
  });

  describe("in an A2A Session", () => {
    const a2aAgentSession = { a2aEndpointId: "ep-1", agentId: "a1" };

    it("refuses the Owner before writing", async () => {
      mockExistingAgentSession.mockResolvedValueOnce([a2aAgentSession]);

      await expect(start(true)).rejects.toThrow(ConflictError);
      expect(mockStream).not.toHaveBeenCalled();
    });

    it("lets the A2A client continue it", async () => {
      mockExistingAgentSession
        .mockResolvedValueOnce([a2aAgentSession])
        .mockResolvedValueOnce([{ includeMemories: false }]);

      await expect(start(true, "a2a")).resolves.toBeInstanceOf(Response);
      expect(mockStream).toHaveBeenCalled();
    });

    it("leaves Memories out when the endpoint does", async () => {
      mockExistingAgentSession
        .mockResolvedValueOnce([a2aAgentSession])
        .mockResolvedValueOnce([{ includeMemories: false }]);

      await start(true, "a2a");

      expect(retrieveMemorySnapshot).not.toHaveBeenCalled();
      expect(runInput()).toMatchObject({
        memorySnapshot: undefined,
        includeMemories: false,
      });
    });

    it("includes them when the endpoint does", async () => {
      mockExistingAgentSession
        .mockResolvedValueOnce([a2aAgentSession])
        .mockResolvedValueOnce([{ includeMemories: true }]);

      await start(true, "a2a");

      expect(runInput()).toMatchObject({
        memorySnapshot: freshSnapshotJson,
        includeMemories: true,
      });
    });

    it("leaves them out of a Session whose endpoint was deleted", async () => {
      mockExistingAgentSession
        .mockResolvedValueOnce([a2aAgentSession])
        .mockResolvedValueOnce([]);

      await start(true, "a2a");

      expect(retrieveMemorySnapshot).not.toHaveBeenCalled();
      expect(runInput()).toMatchObject({
        includeMemories: false,
      });
    });
  });
});
