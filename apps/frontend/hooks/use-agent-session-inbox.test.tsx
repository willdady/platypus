import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { InboxEntryView } from "@/lib/agent-session-inbox";
import {
  resetSharedSpies,
  stubAcceptedSave,
  stubRejectedSave,
  toastError,
  toastSuccess,
} from "@/test/test-utils";
import { AGENT_SESSION_LIST_POLL_INTERVAL_MS } from "@/lib/agent-session-list-poll";
import { INBOX_POLL_INTERVAL_MS } from "@/lib/turn-recovery";
import { useAgentSessionInbox } from "./use-agent-session-inbox";

const SESSION_URL =
  "http://test/organizations/org1/workspaces/ws1/sessions/agent-session-1";

const read = vi.hoisted(() => ({
  calls: [] as Array<{
    entity: string;
    scope: unknown;
    config: Record<string, unknown> | undefined;
  }>,
  data: undefined as { results: InboxEntryView[] } | undefined,
  mutate: vi.fn(),
}));

vi.mock("@/hooks/use-scoped-swr", () => ({
  useScopedSWR: (
    entity: string,
    scope: unknown,
    config?: Record<string, unknown>,
  ) => {
    read.calls.push({ entity, scope, config });
    return { data: read.data, isLoading: false, mutate: read.mutate };
  },
}));

function sentBody(init: RequestInit | undefined): Record<string, unknown> {
  if (!init || typeof init.body !== "string") {
    throw new Error("The request carried no JSON body");
  }
  const parsed: unknown = JSON.parse(init.body);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("The request body was not an object");
  }
  return parsed as Record<string, unknown>;
}

function entry(id: string, text = "hello"): InboxEntryView {
  return {
    id,
    agentSessionId: "agent-session-1",
    position: 1,
    kind: "user",
    delivery: "queue",
    parts: [{ type: "text", text }] as InboxEntryView["parts"],
    search: false,
    state: "waiting",
    taskAgentSessionId: null,
    taskOutcome: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function setup(
  ownTurnLive = false,
  extra: { taskRunning?: boolean; resultWaiting?: boolean } = {},
) {
  const { result } = renderHook(() =>
    useAgentSessionInbox({
      scope: { orgId: "org1", workspaceId: "ws1" },
      agentSessionId: "agent-session-1",
      agentSessionUrl: SESSION_URL,
      ownTurnLive,
      ...extra,
    }),
  );
  return result.current;
}

function inboxRead() {
  const call = read.calls.at(-1);
  if (!call) throw new Error("the inbox was never read");
  return call;
}

beforeEach(() => {
  resetSharedSpies();
  read.calls = [];
  read.data = { results: [] };
  read.mutate.mockReset();
  read.mutate.mockResolvedValue(undefined);
});

describe("reading the inbox", () => {
  it("reads the Session's inbox through the scoped read", () => {
    setup();

    expect(inboxRead().entity).toBe("sessions/agent-session-1/inbox");
  });

  it("polls while entries are waiting and this tab has no live stream", () => {
    setup(false);
    const refreshInterval = inboxRead().config?.refreshInterval as (
      data: unknown,
    ) => number;

    expect(refreshInterval({ results: [entry("one")] })).toBe(
      INBOX_POLL_INTERVAL_MS,
    );
    expect(refreshInterval({ results: [] })).toBe(0);

    setup(true);
    const liveRefreshInterval = inboxRead().config?.refreshInterval as (
      data: unknown,
    ) => number;
    expect(liveRefreshInterval({ results: [entry("one")] })).toBe(0);
  });

  it("does not poll for waiting task results", () => {
    setup(false);
    const refreshInterval = inboxRead().config?.refreshInterval as (
      data: unknown,
    ) => number;
    const waitingResult: InboxEntryView = {
      ...entry("task_result_child-1"),
      kind: "task_result",
      delivery: null,
      state: "waiting",
      taskAgentSessionId: "child-1",
      taskOutcome: "succeeded",
    };

    expect(refreshInterval({ results: [waitingResult] })).toBe(0);
  });

  it("polls the waiting list every 3 seconds while a task runs or a result can start a reply", () => {
    setup(false, { taskRunning: true });
    const taskInterval = inboxRead().config?.refreshInterval as (
      data: unknown,
    ) => number;
    expect(taskInterval({ results: [] })).toBe(
      AGENT_SESSION_LIST_POLL_INTERVAL_MS,
    );

    setup(false, { resultWaiting: true });
    const resultInterval = inboxRead().config?.refreshInterval as (
      data: unknown,
    ) => number;
    expect(resultInterval({ results: [] })).toBe(
      AGENT_SESSION_LIST_POLL_INTERVAL_MS,
    );

    setup(false, { taskRunning: true, resultWaiting: true });
    const waitingInterval = inboxRead().config?.refreshInterval as (
      data: unknown,
    ) => number;
    expect(waitingInterval({ results: [entry("one")] })).toBe(
      INBOX_POLL_INTERVAL_MS,
    );
  });

  it("returns the waiting entries from the read", () => {
    read.data = { results: [entry("one"), entry("two")] };

    expect(setup().entries.map((row) => row.id)).toEqual(["one", "two"]);
  });
});

describe("queueing a message", () => {
  it("posts to the inbox with delivery queue, search and parts, then refreshes", async () => {
    const fetchMock = stubAcceptedSave({ id: "queued" }, 201);
    const inbox = setup();

    const outcome = await inbox.saveEntry({
      id: "queued",
      parts: [{ type: "text", text: "next" }] as InboxEntryView["parts"],
      search: true,
      delivery: "queue",
    });

    expect(outcome.outcome).toBe("success");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${SESSION_URL}/inbox`);
    expect(init).toMatchObject({ method: "POST" });
    expect(sentBody(init)).toEqual({
      id: "queued",
      parts: [{ type: "text", text: "next" }],
      delivery: "queue",
      search: true,
    });
    await waitFor(() => expect(read.mutate).toHaveBeenCalled());
  });

  it("does not refresh when the save is refused", async () => {
    stubRejectedSave("Inbox refused", 403);
    const inbox = setup();

    const outcome = await inbox.saveEntry({
      id: "queued",
      parts: [{ type: "text", text: "next" }] as InboxEntryView["parts"],
      search: false,
      delivery: "queue",
    });

    expect(outcome).toMatchObject({
      outcome: "forbidden",
      message: "Inbox refused",
    });
    expect(read.mutate).not.toHaveBeenCalled();
  });

  it("saves a steering message through the same path with delivery steer", async () => {
    const fetchMock = stubAcceptedSave({ id: "steered" }, 201);
    const inbox = setup();

    const outcome = await inbox.saveEntry({
      id: "steered",
      parts: [{ type: "text", text: "change it" }] as InboxEntryView["parts"],
      search: true,
      delivery: "steer",
    });

    expect(outcome.outcome).toBe("success");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${SESSION_URL}/inbox`);
    expect(init).toMatchObject({ method: "POST" });
    expect(sentBody(init)).toEqual({
      id: "steered",
      parts: [{ type: "text", text: "change it" }],
      delivery: "steer",
      search: true,
    });
    await waitFor(() => expect(read.mutate).toHaveBeenCalled());
  });
});

describe("editing a waiting entry", () => {
  it("patches the parts and refreshes", async () => {
    const fetchMock = stubAcceptedSave({ id: "one" });
    const inbox = setup();

    const saved = await inbox.updateEntry(entry("one", "old"), "new");

    expect(saved).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${SESSION_URL}/inbox/one`);
    expect(init).toMatchObject({ method: "PATCH" });
    expect(sentBody(init)).toEqual({
      parts: [{ type: "text", text: "new" }],
    });
    expect(toastSuccess).toHaveBeenCalledWith("Message updated");
    expect(read.mutate).toHaveBeenCalled();
  });

  it("says so and refreshes when the entry was delivered in the meantime", async () => {
    stubRejectedSave("This Inbox entry is no longer waiting", 409);
    const inbox = setup();

    const saved = await inbox.updateEntry(entry("one"), "new");

    expect(saved).toBe(true);
    expect(toastError).toHaveBeenCalledWith(
      "This Inbox entry is no longer waiting",
    );
    expect(read.mutate).toHaveBeenCalled();
  });

  it("keeps the edit open and reports another failure", async () => {
    stubRejectedSave("Nope", 500);
    const inbox = setup();

    const saved = await inbox.updateEntry(entry("one"), "new");

    expect(saved).toBe(false);
    expect(toastError).toHaveBeenCalledWith("Nope");
    expect(read.mutate).not.toHaveBeenCalled();
  });
});

describe("changing a waiting entry's delivery", () => {
  it("patches only the delivery and refreshes", async () => {
    const fetchMock = stubAcceptedSave({ ...entry("one"), delivery: "steer" });
    const inbox = setup();

    const changed = await inbox.changeDelivery(entry("one"), "steer");

    expect(changed).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${SESSION_URL}/inbox/one`);
    expect(init).toMatchObject({ method: "PATCH" });
    expect(sentBody(init)).toEqual({ delivery: "steer" });
    expect(toastSuccess).toHaveBeenCalledWith(
      "Message will wait for the next step",
    );
    await waitFor(() => expect(read.mutate).toHaveBeenCalled());
  });

  it("says so and refreshes when the entry was delivered in the meantime", async () => {
    stubRejectedSave("This Inbox entry is no longer waiting", 409);
    const inbox = setup();

    const changed = await inbox.changeDelivery(entry("one"), "queue");

    expect(changed).toBe(true);
    expect(toastError).toHaveBeenCalledWith(
      "This Inbox entry is no longer waiting",
    );
    expect(read.mutate).toHaveBeenCalled();
  });

  it("keeps the list as it was and reports another failure", async () => {
    stubRejectedSave("Nope", 500);
    const inbox = setup();

    const changed = await inbox.changeDelivery(entry("one"), "queue");

    expect(changed).toBe(false);
    expect(toastError).toHaveBeenCalledWith("Nope");
    expect(read.mutate).not.toHaveBeenCalled();
  });
});

describe("removing a waiting entry", () => {
  it("deletes the entry and updates the list", async () => {
    const fetchMock = stubAcceptedSave({ message: "Inbox entry removed" });
    read.data = { results: [entry("one"), entry("two")] };
    const inbox = setup();

    const removed = await inbox.removeEntry(entry("one"));

    expect(removed).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${SESSION_URL}/inbox/one`);
    expect(init).toMatchObject({ method: "DELETE" });
    const updater = read.mutate.mock.calls[0]?.[0] as (current: {
      results: InboxEntryView[];
    }) => { results: InboxEntryView[] };
    expect(updater({ results: [entry("one"), entry("two")] }).results).toEqual([
      entry("two"),
    ]);
  });

  it("reports a conflict and refreshes", async () => {
    stubRejectedSave("This Inbox entry is no longer waiting", 409);
    const inbox = setup();

    const removed = await inbox.removeEntry(entry("one"));

    expect(removed).toBe(true);
    expect(toastError).toHaveBeenCalledWith(
      "This Inbox entry is no longer waiting",
    );
    expect(read.mutate).toHaveBeenCalled();
  });
});
