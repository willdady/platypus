import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { SWRConfig } from "swr";
import { authMock, jsonResponse, resetSharedSpies } from "@/test/test-utils";
import { useAgentSessionInbox } from "./use-agent-session-inbox";
import { useAgentSessionTranscript } from "./use-agent-session-transcript";

vi.mock("@/components/auth-provider", () => authMock);

const scope = { orgId: "org1", workspaceId: "ws1" };
const SESSION_URL =
  "http://test/organizations/org1/workspaces/ws1/sessions/session-1";

let server: { status: string; waiting: boolean };
let reads: string[];

beforeEach(() => {
  resetSharedSpies();
  vi.useFakeTimers();
  server = { status: "succeeded", waiting: false };
  reads = [];
  vi.stubGlobal("fetch", (url: string) => {
    reads.push(url);
    return Promise.resolve(
      jsonResponse(
        200,
        url.endsWith("/inbox")
          ? { results: server.waiting ? [{ id: "one", kind: "user" }] : [] }
          : { id: "session-1", status: server.status, messages: [] },
      ),
    );
  });
});

afterEach(() => {
  vi.useRealTimers();
});

function wrapper({ children }: { children: ReactNode }) {
  return (
    <SWRConfig value={{ provider: () => new Map() }}>{children}</SWRConfig>
  );
}

function setMessages() {}

function renderSession() {
  return renderHook(
    () => ({
      session: useAgentSessionTranscript({
        scope,
        agentSessionId: "session-1",
        agentSessionUrl: SESSION_URL,
        messages: [],
        setMessages,
        status: "ready",
        error: undefined,
      }),
      inbox: useAgentSessionInbox({
        scope,
        agentSessionId: "session-1",
        agentSessionUrl: SESSION_URL,
        ownTurnLive: false,
      }),
    }),
    { wrapper },
  );
}

async function redrawFor(
  view: ReturnType<typeof renderSession>,
  milliseconds: number,
) {
  for (let passed = 0; passed < milliseconds; passed += 500) {
    await act(() => vi.advanceTimersByTimeAsync(500));
    view.rerender();
  }
}

function readsOf(url: string) {
  return reads.filter((read) => read === url).length;
}

it("keeps reading a running Session and its Inbox while the page redraws", async () => {
  server = { status: "running", waiting: true };
  const view = renderSession();
  await redrawFor(view, 500);
  reads = [];

  await redrawFor(view, 10_000);

  expect(readsOf(SESSION_URL)).toBe(5);
  expect(readsOf(`${SESSION_URL}/inbox`)).toBe(5);
});

it("starts reading when a Session goes live and stops when its run ends", async () => {
  const view = renderSession();
  await redrawFor(view, 5_000);
  expect(readsOf(SESSION_URL)).toBe(1);

  server.status = "running";
  act(() => view.result.current.session.refreshAgentSession());
  await redrawFor(view, 4_500);
  expect(readsOf(SESSION_URL)).toBe(4);

  server.status = "succeeded";
  await redrawFor(view, 3_000);
  reads = [];
  await redrawFor(view, 10_000);
  expect(readsOf(SESSION_URL)).toBe(0);
});
