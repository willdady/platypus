import { describe, expect, it } from "vitest";
import type { TaskRequest } from "@platypus/schemas";
import type { PlatypusUIMessage } from "../types.ts";
import {
  automaticRepliesPausedFor,
  automaticTurnMayStart,
  countAutomaticTurns,
  deliverableWaitingTaskResults,
} from "./automatic-replies.ts";

const user = (
  id: string,
  delegatedSessions?: Record<string, string>,
): PlatypusUIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text: id }],
  ...(delegatedSessions ? { metadata: { delegatedSessions } } : {}),
});

const assistant = (
  id: string,
  options: {
    automatic?: true;
    delegatedSessions?: Record<string, string>;
  } = {},
): PlatypusUIMessage => ({
  id,
  role: "assistant",
  parts: [{ type: "text", text: id }],
  ...(options.automatic || options.delegatedSessions
    ? {
        metadata: {
          ...(options.automatic ? { automatic: true as const } : {}),
          ...(options.delegatedSessions
            ? { delegatedSessions: options.delegatedSessions }
            : {}),
        },
      }
    : {}),
});

const steering = (id: string): PlatypusUIMessage => ({
  id,
  role: "assistant",
  parts: [
    { type: "text", text: id },
    {
      type: "steering-message",
      id: `steer-${id}`,
      parts: [{ type: "text", text: "steered" }],
    },
  ] as PlatypusUIMessage["parts"],
});

const waitingResult = (
  id: string,
  outcome: string = "succeeded",
  createdAt = new Date("2026-01-01T00:00:02.000Z"),
) => ({
  kind: "task_result",
  state: "waiting",
  taskAgentSessionId: id,
  taskOutcome: outcome,
  taskRequests: null as TaskRequest[] | null,
  createdAt,
});

describe("automatic reply rules", () => {
  it("counts automatic assistants back to the nearest User message or steering part", () => {
    expect(
      countAutomaticTurns([
        user("u1"),
        assistant("a1", { automatic: true }),
        assistant("a2", { automatic: true }),
      ]),
    ).toBe(2);
    expect(
      countAutomaticTurns([
        user("u1"),
        assistant("a1", { automatic: true }),
        user("u2"),
        assistant("a2", { automatic: true }),
      ]),
    ).toBe(1);
    expect(
      countAutomaticTurns([
        user("u1"),
        assistant("a1", { automatic: true }),
        assistant("a2", { automatic: true }),
        steering("a3"),
        assistant("a4", { automatic: true }),
      ]),
    ).toBe(1);
    expect(countAutomaticTurns([user("u1"), assistant("a1")])).toBe(0);
  });

  it("needs a deliverable result that was not stopped to start, but includes stopped results when it does", () => {
    const path = [
      user("u1", { call: "s1", call2: "s2", call3: "s3" }),
      assistant("a1"),
    ];
    expect(
      deliverableWaitingTaskResults({
        messages: path,
        waiting: [waitingResult("s1", "stopped")],
      }).trigger,
    ).toEqual([]);
    const both = deliverableWaitingTaskResults({
      messages: path,
      waiting: [
        waitingResult("s1", "stopped"),
        waitingResult("s2", "failed"),
        waitingResult("s3", "succeeded"),
      ],
    });
    expect(both.deliverable.map((entry) => entry.taskAgentSessionId)).toEqual([
      "s1",
      "s2",
      "s3",
    ]);
    expect(both.trigger.map((entry) => entry.taskAgentSessionId)).toEqual([
      "s2",
      "s3",
    ]);
    expect(
      deliverableWaitingTaskResults({
        messages: [user("u1")],
        waiting: [waitingResult("s1")],
      }).deliverable,
    ).toEqual([]);
  });

  it("never starts with MAX_AUTOMATIC_TURNS=0", () => {
    const path = [user("u1", { call: "s1" }), assistant("a1")];
    expect(
      automaticTurnMayStart({
        session: { status: "succeeded", lastTurnAt: null },
        messages: path,
        waiting: [waitingResult("s1")],
        maxTurns: 0,
      }),
    ).toBe(false);
    expect(
      automaticRepliesPausedFor({
        session: { status: "succeeded", lastTurnAt: null },
        messages: path,
        waiting: [waitingResult("s1")],
        maxTurns: 0,
      }),
    ).toBe("limit");
  });

  it("stops at the limit and reports it", () => {
    const path = [user("u1", { call: "s1" }), assistant("a1")];
    expect(
      automaticTurnMayStart({
        session: { status: "succeeded", lastTurnAt: null },
        messages: path,
        waiting: [waitingResult("s1")],
        maxTurns: 1,
      }),
    ).toBe(true);
    const atLimit = [
      user("u1", { call: "s1" }),
      assistant("a1", { automatic: true }),
    ];
    expect(
      automaticTurnMayStart({
        session: { status: "succeeded", lastTurnAt: null },
        messages: atLimit,
        waiting: [waitingResult("s1")],
        maxTurns: 1,
      }),
    ).toBe(false);
    expect(
      automaticRepliesPausedFor({
        session: { status: "succeeded", lastTurnAt: null },
        messages: atLimit,
        waiting: [waitingResult("s1")],
        maxTurns: 1,
      }),
    ).toBe("limit");
  });

  it("reports stopped after a cancelled last run", () => {
    const path = [user("u1", { call: "s1" }), assistant("a1")];
    expect(
      automaticTurnMayStart({
        session: { status: "cancelled", lastTurnAt: null },
        messages: path,
        waiting: [waitingResult("s1")],
      }),
    ).toBe(false);
    expect(
      automaticRepliesPausedFor({
        session: { status: "cancelled", lastTurnAt: null },
        messages: path,
        waiting: [waitingResult("s1")],
      }),
    ).toBe("stopped");
  });

  it("waits after a failed run until a result is newer than the last Turn", () => {
    const path = [user("u1", { call: "s1" }), assistant("a1")];
    const lastTurnAt = new Date("2026-01-01T00:00:05.000Z");
    const older = waitingResult(
      "s1",
      "succeeded",
      new Date("2026-01-01T00:00:04.000Z"),
    );
    expect(
      automaticTurnMayStart({
        session: { status: "failed", lastTurnAt },
        messages: path,
        waiting: [older],
      }),
    ).toBe(false);
    expect(
      automaticRepliesPausedFor({
        session: { status: "failed", lastTurnAt },
        messages: path,
        waiting: [older],
      }),
    ).toBeNull();
    const newer = waitingResult(
      "s1",
      "succeeded",
      new Date("2026-01-01T00:00:06.000Z"),
    );
    expect(
      automaticTurnMayStart({
        session: { status: "failed", lastTurnAt },
        messages: path,
        waiting: [newer],
      }),
    ).toBe(true);
  });
});
