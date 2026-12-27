import { afterEach, describe, expect, it, vi } from "vitest";

const { mockStartNextTurnFromInbox } = vi.hoisted(() => ({
  mockStartNextTurnFromInbox: vi.fn(),
}));

vi.mock("./agent-session-inbox.ts", () => ({
  startNextTurnFromInbox: mockStartNextTurnFromInbox,
}));
vi.mock("../runs/run-registry.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../runs/run-registry.ts")>();
  return { ...actual, runRegistry: new actual.RunRegistry() };
});

const { runRegistry } = await import("../runs/run-registry.ts");
await import("./agent-session-inbox.ts");
const { kickNextInboxTurn } = await import("./next-turn-kick.ts");

afterEach(() => {
  vi.clearAllMocks();
});

describe("kickNextInboxTurn", () => {
  it("starts no Turn once the registry is stopping", async () => {
    runRegistry.beginStop();

    kickNextInboxTurn({ agentSessionId: "chat-1", workspaceId: "ws-1" });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    expect(mockStartNextTurnFromInbox).not.toHaveBeenCalled();
  });
});
