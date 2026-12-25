import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockStream, mockExistingAgentSession } = vi.hoisted(() => ({
  mockStream: vi.fn(),
  mockExistingAgentSession: vi.fn(),
}));

vi.mock("../index.ts", () => ({
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: mockExistingAgentSession,
          orderBy: vi.fn(() => ({ limit: mockExistingAgentSession })),
        })),
      })),
    })),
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
  retrieveRecentSummaries: vi.fn(() => Promise.resolve([])),
  formatSummariesForSystemPrompt: vi.fn(() => "fresh-block"),
}));

import { startTurn } from "./turn-start.ts";
import {
  retrieveRecentSummaries,
  formatSummariesForSystemPrompt,
} from "./memory-retrieval.ts";
import type { WorkspaceScope } from "../scope.ts";
import type { RunInput } from "../runs/types.ts";
import { currentRunSource } from "../event-causation.ts";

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
    mockStream.mockResolvedValue(new Response("ok"));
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

    expect(retrieveRecentSummaries).toHaveBeenCalledWith(
      "u1",
      "w1",
      expect.any(Date),
    );
    const input = runInput();
    expect(input.memorySnapshot).toBe("fresh-block");
    expect(input.includeMemories).toBe(true);
    expect(input.memoryTools).toBe(true);
  });

  it("skips Memories retrieval altogether when excluded", async () => {
    await start(false);

    expect(retrieveRecentSummaries).not.toHaveBeenCalled();
    const input = runInput();
    expect(input.memorySnapshot).toBeUndefined();
    expect(input.includeMemories).toBe(false);
    expect(input.memoryTools).toBe(false);
  });

  it("keeps the pinned block when a long previous turn ended recently, even after the day's summary is rewritten", async () => {
    const now = Date.now();
    mockExistingAgentSession.mockResolvedValueOnce([
      {
        memorySnapshot: "pinned-block",
        lastTurnAt: new Date(now - 66 * 60 * 1000),
        runHeartbeatAt: new Date(now - 27 * 60 * 1000),
        status: "idle",
        updatedAt: new Date(),
        a2aEndpointId: null,
        agentId: "a1",
      },
    ]);
    vi.mocked(formatSummariesForSystemPrompt).mockReturnValueOnce(
      "rewritten-block",
    );

    await start(true);

    expect(runInput().memorySnapshot).toBe("pinned-block");
    expect(retrieveRecentSummaries).not.toHaveBeenCalled();
    expect(formatSummariesForSystemPrompt).not.toHaveBeenCalled();
  });

  it("serves the Memory tools with Memories in a Session started in the UI", async () => {
    mockExistingAgentSession.mockResolvedValueOnce([
      { a2aEndpointId: null, agentId: "a1" },
    ]);

    await start(true);

    expect(runInput()).toMatchObject({
      includeMemories: true,
      memoryTools: true,
    });
  });

  it("refuses a turn in a Session whose stored Agent is unavailable, even with another Agent named", async () => {
    mockExistingAgentSession
      .mockResolvedValueOnce([
        {
          a2aEndpointId: null,
          triggerRunId: null,
          agentId: "gone",
        },
      ])
      .mockResolvedValueOnce([]);

    await expect(start(true)).rejects.toThrow(
      "This Session's Agent is no longer available in this Workspace and cannot be continued",
    );
    expect(mockStream).not.toHaveBeenCalled();
  });

  describe("in an A2A Session", () => {
    const a2aAgentSession = { a2aEndpointId: "ep-1", agentId: "a1" };

    it("refuses the Owner before writing", async () => {
      mockExistingAgentSession.mockResolvedValueOnce([a2aAgentSession]);

      await expect(start(true)).rejects.toThrow(
        "This Session belongs to an A2A client and can't be changed here",
      );
      expect(mockStream).not.toHaveBeenCalled();
    });

    it("lets the A2A client continue it", async () => {
      mockExistingAgentSession
        .mockResolvedValueOnce([a2aAgentSession])
        .mockResolvedValueOnce([{ includeMemories: false }]);

      await expect(start(true, "a2a")).resolves.toBeInstanceOf(Response);
      expect(mockStream).toHaveBeenCalled();
    });

    it("leaves Memories and the Memory tools out when the endpoint does", async () => {
      mockExistingAgentSession
        .mockResolvedValueOnce([a2aAgentSession])
        .mockResolvedValueOnce([{ includeMemories: false }]);

      await start(true, "a2a");

      expect(retrieveRecentSummaries).not.toHaveBeenCalled();
      expect(runInput()).toMatchObject({
        memorySnapshot: undefined,
        includeMemories: false,
        memoryTools: false,
      });
    });

    it("includes them when the endpoint does", async () => {
      mockExistingAgentSession
        .mockResolvedValueOnce([a2aAgentSession])
        .mockResolvedValueOnce([{ includeMemories: true }]);

      await start(true, "a2a");

      expect(runInput()).toMatchObject({
        memorySnapshot: "fresh-block",
        includeMemories: true,
        memoryTools: true,
      });
    });

    it("leaves them out of a Session whose endpoint was deleted", async () => {
      mockExistingAgentSession
        .mockResolvedValueOnce([a2aAgentSession])
        .mockResolvedValueOnce([]);

      await start(true, "a2a");

      expect(retrieveRecentSummaries).not.toHaveBeenCalled();
      expect(runInput()).toMatchObject({
        includeMemories: false,
        memoryTools: false,
      });
    });
  });
});
