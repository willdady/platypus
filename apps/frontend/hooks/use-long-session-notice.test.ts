import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { AgentSession, PlatypusUIMessage } from "@platypus/schemas";
import type { Serialized } from "@/lib/api-write";

const isLongAgentSession = vi.hoisted(() => vi.fn());

vi.mock("@/lib/long-session-notice", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/long-session-notice")>();
  return { ...actual, isLongAgentSession };
});

import { useLongSessionNotice } from "./use-long-session-notice";

const HOUR_MS = 60 * 60 * 1000;

function message(id: string): PlatypusUIMessage {
  return { id, role: "user", parts: [{ type: "text", text: id }] };
}

function session(
  overrides: Partial<Serialized<AgentSession>> = {},
): Serialized<AgentSession> {
  const createdAt = new Date(Date.now() - 2 * HOUR_MS).toISOString();
  return {
    id: "session-1",
    workspaceId: "ws-1",
    status: "succeeded",
    agentId: "agent-1",
    createdAt,
    updatedAt: createdAt,
    lastActiveAt: createdAt,
    ...overrides,
  };
}

function props(
  overrides: Partial<Parameters<typeof useLongSessionNotice>[0]> = {},
) {
  return {
    agentSessionId: "session-1",
    agentSessionData: session(),
    messages: [message("u1")],
    isRunning: false,
    isOwner: true,
    agentAvailable: true,
    ...overrides,
  };
}

describe("useLongSessionNotice", () => {
  beforeEach(() => {
    isLongAgentSession.mockReset();
    isLongAgentSession.mockReturnValue(true);
  });

  it("does not measure while a reply is streaming", () => {
    const { result, rerender } = renderHook(
      (input) => useLongSessionNotice(input),
      { initialProps: props({ isRunning: true }) },
    );

    expect(result.current.show).toBe(false);
    expect(isLongAgentSession).not.toHaveBeenCalled();

    rerender(
      props({
        isRunning: true,
        messages: [message("u1"), message("u2")],
      }),
    );

    expect(isLongAgentSession).not.toHaveBeenCalled();
  });

  it("does not measure a Session active less than 60 minutes ago", () => {
    const { result } = renderHook((input) => useLongSessionNotice(input), {
      initialProps: props({
        agentSessionData: session({
          lastActiveAt: new Date(Date.now() - (HOUR_MS - 60_000)).toISOString(),
        }),
      }),
    });

    expect(result.current.show).toBe(false);
    expect(isLongAgentSession).not.toHaveBeenCalled();
  });

  it("measures once all the cheap conditions hold", () => {
    const { result } = renderHook((input) => useLongSessionNotice(input), {
      initialProps: props(),
    });

    expect(isLongAgentSession).toHaveBeenCalledTimes(1);
    expect(result.current.show).toBe(true);
  });
});
