import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { resetMockDb, seedDb, type FakeDb } from "../test-utils.ts";
import type { Tx } from "../index.ts";
import {
  applyMemoryLimitOnEnable,
  MEMORY_RECENT_SESSION_DAYS,
  MEMORY_RECENT_SESSION_LIMIT,
} from "./memory-session-limit.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const T0 = new Date("2026-09-01T12:00:00.000Z");

const ago = (days: number) => new Date(T0.getTime() - days * DAY_MS);

const session = (
  id: string,
  over: Record<string, unknown> = {},
): Record<string, unknown> => ({
  id,
  workspaceId: "ws-1",
  agentId: "agent-1",
  triggerRunId: null,
  a2aEndpointId: null,
  lastTurnAt: ago(1),
  createdAt: ago(20),
  lastMemoryProcessedAt: null,
  ...over,
});

const message = (
  id: string,
  agentSessionId: string,
  createdAt: Date,
): Record<string, unknown> => ({
  agentSessionId,
  id,
  role: "user",
  parts: [],
  createdAt,
  memoryExcluded: false,
});

const excludedById = (fake: FakeDb): Record<string, boolean> =>
  Object.fromEntries(
    fake.tables.agent_session_message.map((row): [string, boolean] => [
      String(row.id),
      Boolean(row.memoryExcluded),
    ]),
  );

describe("applyMemoryLimitOnEnable", () => {
  let fake: FakeDb;

  beforeEach(() => {
    resetMockDb();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const seedWorld = (overrides: {
    workspace?: Record<string, unknown>;
    sessions?: Record<string, unknown>[];
    messages?: Record<string, unknown>[];
  }) => {
    fake = seedDb({
      workspace: [
        {
          id: "ws-1",
          organizationId: "org-1",
          ownerId: "user-1",
          memoryExtractionProviderId: null,
          ...overrides.workspace,
        },
      ],
      agent_session: overrides.sessions ?? [],
      agent_session_message: overrides.messages ?? [],
    });
  };

  const apply = (next: string | null | undefined) =>
    applyMemoryLimitOnEnable(fake.handle as Tx, "ws-1", next);

  it("marks every message of a Session outside the limit under a row lock", async () => {
    const recent = Array.from({ length: MEMORY_RECENT_SESSION_LIMIT }, (_, i) =>
      session(`recent-${i + 1}`, { lastTurnAt: ago(i + 1) }),
    );
    const sessions = [
      ...recent,
      session("sixth", { lastTurnAt: ago(6) }),
      session("old", { lastTurnAt: ago(MEMORY_RECENT_SESSION_DAYS + 1) }),
      session("trigger", { triggerRunId: "run-1", lastTurnAt: ago(0.1) }),
      session("a2a", { a2aEndpointId: "ep-1", lastTurnAt: ago(0.1) }),
    ];
    seedWorld({
      sessions,
      messages: sessions.map(({ id }) =>
        message(`${id as string}-message`, id as string, ago(1)),
      ),
    });

    await apply("provider-1");

    const excluded = excludedById(fake);
    for (const { id } of recent) {
      expect(excluded[`${id as string}-message`]).toBe(false);
    }
    expect(excluded["sixth-message"]).toBe(true);
    expect(excluded["old-message"]).toBe(true);
    expect(excluded["trigger-message"]).toBe(true);
    expect(excluded["a2a-message"]).toBe(true);
    expect(
      fake.queries.find(
        (query) => query.kind === "select" && query.table === "workspace",
      )?.lock,
    ).toBe("update");
  });

  it("marks only messages created after lastMemoryProcessedAt", async () => {
    seedWorld({
      sessions: [
        session("old-read", {
          lastTurnAt: ago(40),
          lastMemoryProcessedAt: ago(10),
        }),
        session("old-never-read", { lastTurnAt: ago(40) }),
      ],
      messages: [
        message("before", "old-read", ago(11)),
        message("at-cutoff", "old-read", ago(10)),
        message("after", "old-read", ago(9)),
        message("never", "old-never-read", ago(41)),
      ],
    });

    await apply("provider-1");

    expect(excludedById(fake)).toEqual({
      before: false,
      "at-cutoff": false,
      after: true,
      never: true,
    });
  });

  it("leaves messages the job already read unmarked when turned off and on again", async () => {
    seedWorld({
      workspace: { memoryExtractionProviderId: "provider-1" },
      sessions: [
        session("old", {
          lastTurnAt: ago(40),
          lastMemoryProcessedAt: ago(10),
        }),
      ],
      messages: [
        message("read", "old", ago(11)),
        message("unread", "old", ago(9)),
      ],
    });

    fake.tables.workspace[0].memoryExtractionProviderId = null;
    await apply("provider-1");

    expect(excludedById(fake)).toEqual({ read: false, unread: true });
  });

  it("marks nothing when the Provider changes while Memory is on", async () => {
    seedWorld({
      workspace: { memoryExtractionProviderId: "provider-1" },
      sessions: [session("old", { lastTurnAt: ago(40) })],
      messages: [message("old-message", "old", ago(41))],
    });

    await apply("provider-2");

    expect(excludedById(fake)).toEqual({ "old-message": false });
    expect(fake.queries.some((query) => query.kind === "update")).toBe(false);
  });

  it("does nothing when Memory is off or the setting is left out", async () => {
    seedWorld({
      sessions: [session("old", { lastTurnAt: ago(40) })],
      messages: [message("old-message", "old", ago(41))],
    });

    await apply(null);
    await apply(undefined);

    expect(excludedById(fake)).toEqual({ "old-message": false });
    expect(fake.queries).toEqual([]);
  });
});
