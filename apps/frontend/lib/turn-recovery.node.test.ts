import { describe, it, expect } from "vitest";
import type {
  AgentSessionStatus as RunStatus,
  PlatypusUIMessage,
} from "@platypus/schemas";
import type { ChatStatus as TurnStatus } from "ai";
import { AGENT_SESSION_LIST_POLL_INTERVAL_MS } from "./agent-session-list-poll";
import type { InboxEntryView } from "./agent-session-inbox";
import {
  TURN_POLL_INTERVAL_MS,
  INBOX_POLL_INTERVAL_MS,
  inboxPollIntervalMs,
  resultWaitingForAutomaticReply,
  turnPollIntervalMs,
  classifyTurnError,
  composerTurnStatus,
  isRunHeldElsewhere,
  snapshotMayLand,
  snapshotMessages,
  transcriptExtent,
} from "./turn-recovery";

function user(text: string): PlatypusUIMessage {
  return {
    id: `u-${text}`,
    role: "user",
    parts: [{ type: "text", text }],
  };
}

function assistant(text: string, extraParts = 0): PlatypusUIMessage {
  return {
    id: "a-1",
    role: "assistant",
    parts: [
      { type: "text", text },
      ...Array.from({ length: extraParts }, (_, i) => ({
        type: "tool-getCard",
        toolCallId: `call-${i}`,
        state: "output-available",
        input: {},
        output: {},
      })),
    ],
  } as PlatypusUIMessage;
}

function belief(
  runStatus: RunStatus | undefined,
  turnStatus: TurnStatus,
  turnEstablished = false,
) {
  return { runStatus, turnStatus, turnEstablished };
}

describe("turnPollIntervalMs", () => {
  it.each([
    ["succeeded", "submitted"],
    ["succeeded", "streaming"],
    ["running", "submitted"],
    ["running", "streaming"],
    [undefined, "submitted"],
    [undefined, "streaming"],
  ] as const)(
    "does not poll under this tab's own stream (row %s, turn %s)",
    (runStatus, turnStatus) => {
      expect(turnPollIntervalMs(belief(runStatus, turnStatus, true))).toBe(0);
    },
  );

  it("keeps polling after a stream drops while the run is still going", () => {
    expect(turnPollIntervalMs(belief("running", "error", true))).toBe(
      TURN_POLL_INTERVAL_MS,
    );
  });

  it("keeps polling after a drop on a Session with no row yet", () => {
    expect(turnPollIntervalMs(belief(undefined, "error", true))).toBe(
      TURN_POLL_INTERVAL_MS,
    );
  });

  it("polls a run this tab did not start", () => {
    expect(turnPollIntervalMs(belief("running", "ready"))).toBe(
      TURN_POLL_INTERVAL_MS,
    );
  });

  it("stops once the server reports an outcome for a dropped turn", () => {
    for (const runStatus of ["succeeded", "failed", "cancelled"] as const) {
      expect(turnPollIntervalMs(belief(runStatus, "error", true))).toBe(0);
    }
  });

  it("does not poll a turn the server refused", () => {
    expect(turnPollIntervalMs(belief(undefined, "error", false))).toBe(0);
  });

  it("does not poll an idle Session", () => {
    expect(turnPollIntervalMs(belief("succeeded", "ready"))).toBe(0);
    expect(turnPollIntervalMs(belief(undefined, "ready"))).toBe(0);
  });

  it("polls an idle Session while entries are waiting for the next Turn", () => {
    expect(turnPollIntervalMs(belief("succeeded", "ready"), true)).toBe(
      TURN_POLL_INTERVAL_MS,
    );
  });

  it("never polls under this tab's own stream, even while entries wait", () => {
    expect(turnPollIntervalMs(belief("running", "streaming"), true)).toBe(0);
    expect(turnPollIntervalMs(belief("running", "submitted"), true)).toBe(0);
  });

  it("polls an idle Session every 3 seconds while a Task runs or a result can start a reply", () => {
    expect(turnPollIntervalMs(belief("succeeded", "ready"), false, true)).toBe(
      AGENT_SESSION_LIST_POLL_INTERVAL_MS,
    );
    expect(
      turnPollIntervalMs(belief("succeeded", "ready"), false, false, true),
    ).toBe(AGENT_SESSION_LIST_POLL_INTERVAL_MS);
    expect(
      turnPollIntervalMs(belief("succeeded", "ready"), true, true, true),
    ).toBe(TURN_POLL_INTERVAL_MS);
    expect(turnPollIntervalMs(belief("running", "ready"), false, true)).toBe(
      TURN_POLL_INTERVAL_MS,
    );
  });
});

describe("inboxPollIntervalMs", () => {
  it("polls while entries wait and this tab has no live stream", () => {
    expect(inboxPollIntervalMs({ waiting: true, ownTurnLive: false })).toBe(
      INBOX_POLL_INTERVAL_MS,
    );
  });

  it("stops when nothing waits or this tab streams", () => {
    expect(inboxPollIntervalMs({ waiting: false, ownTurnLive: false })).toBe(0);
    expect(inboxPollIntervalMs({ waiting: true, ownTurnLive: true })).toBe(0);
  });

  it("polls the waiting list every 3 seconds for a running Task or a result waiting for a reply", () => {
    expect(
      inboxPollIntervalMs({
        waiting: false,
        ownTurnLive: false,
        taskRunning: true,
      }),
    ).toBe(AGENT_SESSION_LIST_POLL_INTERVAL_MS);
    expect(
      inboxPollIntervalMs({
        waiting: false,
        ownTurnLive: false,
        resultWaiting: true,
      }),
    ).toBe(AGENT_SESSION_LIST_POLL_INTERVAL_MS);
    expect(
      inboxPollIntervalMs({
        waiting: true,
        ownTurnLive: false,
        taskRunning: true,
        resultWaiting: true,
      }),
    ).toBe(INBOX_POLL_INTERVAL_MS);
    expect(
      inboxPollIntervalMs({
        waiting: true,
        ownTurnLive: true,
        taskRunning: true,
      }),
    ).toBe(0);
  });
});

describe("resultWaitingForAutomaticReply", () => {
  const delegated = (
    id: string,
    sessions: Record<string, string>,
  ): PlatypusUIMessage => ({
    id,
    role: "assistant",
    parts: [{ type: "text", text: id }],
    metadata: { delegatedSessions: sessions },
  });

  const resultEntry = (sessionId: string): InboxEntryView => ({
    id: `task_result_${sessionId}`,
    agentSessionId: "session-1",
    position: 1,
    kind: "task_result",
    delivery: null,
    parts: [{ type: "text", text: "Result" }],
    state: "waiting",
    taskAgentSessionId: sessionId,
    taskOutcome: "succeeded",
    taskTurnId: null,
    taskRequests: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });

  const base = () => ({
    sessionStatus: "succeeded" as const,
    automaticRepliesPaused: null,
    lastActiveAt: "2026-01-01T00:01:00.000Z",
    messages: [user("u1"), delegated("a1", { "call-1": "s1" })],
    inboxEntries: [resultEntry("s1")],
  });

  it("ignores a waiting result whose task stopped", () => {
    expect(
      resultWaitingForAutomaticReply({
        ...base(),
        inboxEntries: [{ ...resultEntry("s1"), taskOutcome: "stopped" }],
      }),
    ).toBe(false);
  });

  const answering = (toolCallId: string): InboxEntryView => ({
    ...resultEntry("s1"),
    id: `task_result_${toolCallId}`,
    taskTurnId: `turn-${toolCallId}`,
    taskRequests: [{ toolCallId, text: "Look" }],
  });

  it.each([
    ["call-1", true],
    ["call-elsewhere", false],
  ])("waits for a result answering %s: %s", (toolCallId, waits) => {
    expect(
      resultWaitingForAutomaticReply({
        ...base(),
        inboxEntries: [answering(toolCallId)],
      }),
    ).toBe(waits);
  });

  it("does not take another Session's Tool call with the same id for the request", () => {
    expect(
      resultWaitingForAutomaticReply({
        ...base(),
        messages: [
          user("u1"),
          delegated("a1", { "call-1": "s2" }),
          delegated("a2", { "call-2": "s1" }),
        ],
        inboxEntries: [answering("call-1")],
      }),
    ).toBe(false);
  });

  it("waits for a second result of a Session whose first was delivered", () => {
    const first = answering("call-1");
    const messages = [
      user("u1"),
      {
        ...delegated("a1", { "call-1": "s1", "call-2": "s1" }),
        parts: [
          {
            type: "data-task-result" as const,
            id: first.id,
            data: {
              agentSessionId: "s1",
              agentName: "Child",
              outcome: "succeeded" as const,
              text: "One",
            },
          },
        ],
      },
    ];
    const waits = (inboxEntries: InboxEntryView[]) =>
      resultWaitingForAutomaticReply({ ...base(), messages, inboxEntries });
    expect(waits([first])).toBe(false);
    expect(waits([first, answering("call-2")])).toBe(true);
  });

  it("still waits when a stopped result is joined by a succeeded one", () => {
    expect(
      resultWaitingForAutomaticReply({
        ...base(),
        messages: [
          user("u1"),
          delegated("a1", { "call-1": "s1", "call-2": "s2" }),
        ],
        inboxEntries: [
          { ...resultEntry("s1"), taskOutcome: "stopped" },
          resultEntry("s2"),
        ],
      }),
    ).toBe(true);
  });

  it("is true only for a waiting result whose task is on the shown path and can still start", () => {
    expect(resultWaitingForAutomaticReply(base())).toBe(true);
    expect(
      resultWaitingForAutomaticReply({
        ...base(),
        automaticRepliesPaused: "limit",
      }),
    ).toBe(false);
    expect(
      resultWaitingForAutomaticReply({
        ...base(),
        automaticRepliesPaused: "stopped",
      }),
    ).toBe(false);
    expect(
      resultWaitingForAutomaticReply({ ...base(), sessionStatus: "failed" }),
    ).toBe(false);
    expect(
      resultWaitingForAutomaticReply({
        ...base(),
        messages: [user("u1"), delegated("a1", { "call-1": "other" })],
      }),
    ).toBe(false);
    const approval = {
      id: "a1",
      role: "assistant" as const,
      parts: [
        {
          type: "dynamic-tool" as const,
          toolName: "wipe",
          toolCallId: "tc1",
          state: "approval-requested" as const,
          input: {},
          approval: { id: "ap1", requestReason: "Risky." },
        },
      ],
      metadata: { delegatedSessions: { "call-1": "s1" } },
    } as PlatypusUIMessage;
    expect(
      resultWaitingForAutomaticReply({
        ...base(),
        messages: [user("u1"), approval],
      }),
    ).toBe(false);
  });

  it("waits on a failed Session only for a result created after its last activity", () => {
    expect(
      resultWaitingForAutomaticReply({
        ...base(),
        sessionStatus: "failed",
        lastActiveAt: "2025-12-31T23:59:59.000Z",
      }),
    ).toBe(true);
    expect(
      resultWaitingForAutomaticReply({
        ...base(),
        sessionStatus: "failed",
        lastActiveAt: "2026-01-01T00:00:00.000Z",
      }),
    ).toBe(false);
    expect(
      resultWaitingForAutomaticReply({
        ...base(),
        sessionStatus: "failed",
        messages: [
          user("u1"),
          delegated("a1", { "call-1": "s1", "call-2": "s2" }),
        ],
        inboxEntries: [
          resultEntry("s1"),
          {
            ...resultEntry("s2"),
            createdAt: "2026-01-02T00:00:00.000Z",
          },
        ],
        lastActiveAt: "2026-01-01T00:00:00.000Z",
      }),
    ).toBe(true);
  });
});

describe("isRunHeldElsewhere", () => {
  it("holds the composer after a stream drops mid-run", () => {
    expect(isRunHeldElsewhere(belief("running", "error", true))).toBe(true);
  });

  it("holds the composer after a drop on a Session with no row yet", () => {
    expect(isRunHeldElsewhere(belief(undefined, "error", true))).toBe(true);
  });

  it("holds the composer for a tab that arrived mid-run", () => {
    expect(isRunHeldElsewhere(belief("running", "ready"))).toBe(true);
  });

  it("leaves a turn this tab is streaming alone", () => {
    expect(isRunHeldElsewhere(belief("running", "streaming"))).toBe(false);
    expect(isRunHeldElsewhere(belief("running", "submitted"))).toBe(false);
  });

  it("releases the composer when no run is live", () => {
    expect(isRunHeldElsewhere(belief("failed", "error", true))).toBe(false);
    expect(isRunHeldElsewhere(belief(undefined, "ready"))).toBe(false);
  });

  it("releases the composer after a refused submission on a new Session", () => {
    expect(isRunHeldElsewhere(belief(undefined, "error", false))).toBe(false);
  });
});

describe("classifyTurnError", () => {
  const error = new Error("Failed to fetch");

  it("says nothing when there is no error", () => {
    expect(
      classifyTurnError({
        error: undefined,
        ...belief("running", "streaming"),
      }),
    ).toBe("none");
  });

  it("treats a drop from a live run as recovering, not a failure", () => {
    expect(
      classifyTurnError({ error, ...belief("running", "error", true) }),
    ).toBe("recovering");
  });

  it("treats a drop on a Session with no row yet as recovering", () => {
    expect(
      classifyTurnError({ error, ...belief(undefined, "error", true) }),
    ).toBe("recovering");
  });

  it("says nothing when the run finished while the connection was gone", () => {
    expect(
      classifyTurnError({ error, ...belief("succeeded", "error", true) }),
    ).toBe("none");
  });

  it("reports a run that reached a terminal failed status", () => {
    expect(
      classifyTurnError({ error, ...belief("failed", "error", true) }),
    ).toBe("failure");
  });

  it("reports a request that never established, whatever the row says", () => {
    for (const runStatus of ["running", "succeeded", undefined] as const) {
      expect(
        classifyTurnError({ error, ...belief(runStatus, "error", false) }),
      ).toBe("failure");
    }
  });
});

describe("composerTurnStatus", () => {
  it("presents a run held elsewhere as streaming", () => {
    expect(composerTurnStatus(belief("running", "ready"), "none")).toBe(
      "streaming",
    );
    expect(
      composerTurnStatus(belief("running", "error", true), "recovering"),
    ).toBe("streaming");
  });

  it("clears a recovered drop rather than leaving a failure on the button", () => {
    expect(composerTurnStatus(belief("succeeded", "error", true), "none")).toBe(
      "ready",
    );
  });

  it("keeps the error reading for a turn that actually failed", () => {
    expect(composerTurnStatus(belief("failed", "error", true), "failure")).toBe(
      "error",
    );
    expect(
      composerTurnStatus(belief(undefined, "error", false), "failure"),
    ).toBe("error");
  });

  it("passes an ordinary turn through untouched", () => {
    expect(composerTurnStatus(belief(undefined, "ready"), "none")).toBe(
      "ready",
    );
    expect(composerTurnStatus(belief("running", "streaming"), "none")).toBe(
      "streaming",
    );
    expect(composerTurnStatus(belief("running", "submitted"), "none")).toBe(
      "submitted",
    );
  });
});

describe("transcriptExtent", () => {
  it("counts messages, parts and text", () => {
    expect(transcriptExtent([user("hello"), assistant("hi there", 2)])).toEqual(
      {
        messages: 2,
        parts: 4,
        textLength: 13,
      },
    );
  });

  it("reads an absent transcript as nothing at all", () => {
    expect(transcriptExtent(undefined)).toEqual({
      messages: 0,
      parts: 0,
      textLength: 0,
    });
  });
});

describe("snapshotMayLand", () => {
  const a1 = (text: string) => ({ ...assistant(text), id: "a-1" });
  const a2 = (text: string) => ({ ...assistant(text), id: "a-2" });

  describe("once the run is over", () => {
    it("applies a snapshot equal to what is held", () => {
      const held = [user("q"), assistant("an answer", 1)];

      expect(snapshotMayLand([...held], held, "succeeded")).toBe(true);
    });

    it.each(["succeeded", "failed", "cancelled"] as const)(
      "applies a shorter snapshot when the run %s",
      (status) => {
        const held = [user("q"), a1("an answer"), user("gone")];

        expect(
          snapshotMayLand([user("q"), a1("an answer")], held, status),
        ).toBe(true);
      },
    );

    it("applies an emptied Session", () => {
      expect(snapshotMayLand([], [user("q"), a1("a")], "succeeded")).toBe(true);
    });
  });

  describe("while the run is in progress", () => {
    it("refuses a snapshot whose leaf is behind the text on screen", () => {
      const held = [user("q"), a1("the first two thirds of an answer")];
      const snapshot = [user("q"), a1("the first third")];

      expect(snapshotMayLand(snapshot, held, "running")).toBe(false);
    });

    it("refuses a snapshot whose leaf is missing a part already held", () => {
      const held = [user("q"), assistant("same text", 2)];
      const snapshot = [user("q"), assistant("same text", 1)];

      expect(snapshotMayLand(snapshot, held, "running")).toBe(false);
    });

    it("applies a snapshot whose leaf has moved on", () => {
      const held = [user("q"), a1("the first third")];
      const snapshot = [user("q"), a1("the first third and the rest")];

      expect(snapshotMayLand(snapshot, held, "running")).toBe(true);
    });

    it("applies a mid-path delete under the same leaf", () => {
      const held = [user("q"), a1("an answer"), user("more"), a2("partial")];
      const snapshot = [user("q"), user("more"), a2("partial")];

      expect(snapshotMayLand(snapshot, held, "running")).toBe(true);
    });

    it("refuses a snapshot ending at a message held further up", () => {
      const held = [user("q"), a1("a partial reply")];

      expect(snapshotMayLand([user("q")], held, "running")).toBe(false);
    });

    it("applies a longer snapshot for a different path", () => {
      const held = [user("q"), a1("an answer")];
      const snapshot = [user("q"), a2("another answer"), user("next")];

      expect(snapshotMayLand(snapshot, held, "running")).toBe(true);
    });

    it("applies the first snapshot onto an empty transcript", () => {
      expect(snapshotMayLand([user("q"), a1("a")], [], "running")).toBe(true);
    });
  });
});

describe("snapshotMessages", () => {
  it("reads the messages off a fetched row", () => {
    const messages = [user("q")];
    expect(snapshotMessages({ messages } as never)).toBe(messages);
  });

  it("reads an emptied Session as an empty snapshot", () => {
    expect(snapshotMessages({ messages: [] } as never)).toEqual([]);
  });

  it("reads an absent row as no snapshot", () => {
    expect(snapshotMessages(null)).toBeUndefined();
    expect(snapshotMessages(undefined)).toBeUndefined();
  });
});
