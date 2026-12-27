import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ChatStatus } from "ai";
import type { PlatypusUIMessage } from "@platypus/schemas";
import {
  alternativesRow,
  alternativesTree,
  agentSessionMessage as message,
} from "@/test/agent-session-test-fixtures";
import { resetSharedSpies, toastError } from "@/test/test-utils";
import { AGENT_SESSION_LIST_POLL_INTERVAL_MS } from "@/lib/agent-session-list-poll";
import { TURN_POLL_INTERVAL_MS } from "@/lib/turn-recovery";
import { optionalFetcher } from "@/lib/utils";
import { useAgentSessionTranscript } from "./use-agent-session-transcript";

const AGENT_SESSION_ID = "agent-session-1";
const AGENT_SESSION_URL = `http://test/organizations/org1/workspaces/ws1/sessions/${AGENT_SESSION_ID}`;

type ReadCall = {
  entity: string;
  scope: unknown;
  config: Record<string, unknown> | undefined;
};

const { read, writeAtMock } = vi.hoisted(() => {
  const read: {
    calls: ReadCall[];
    data: unknown;
    isLoading: boolean;
    mutate: ReturnType<typeof vi.fn>;
  } = { calls: [], data: undefined, isLoading: false, mutate: vi.fn() };
  return { read, writeAtMock: vi.fn() };
});

vi.mock("@/hooks/use-scoped-swr", () => ({
  useScopedSWR: (
    entity: string,
    scope: unknown,
    config?: Record<string, unknown>,
  ) => {
    read.calls.push({ entity, scope, config });
    return { data: read.data, isLoading: read.isLoading, mutate: read.mutate };
  },
}));

vi.mock("@/lib/api-write", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-write")>()),
  writeAt: writeAtMock,
}));

function setup(
  initial: {
    messages?: PlatypusUIMessage[];
    status?: ChatStatus;
    error?: Error | undefined;
    inboxWaiting?: boolean;
    taskRunning?: boolean;
    resultWaiting?: boolean;
  } = {},
) {
  const state = {
    messages: initial.messages ?? [],
    status: initial.status ?? "ready",
    error: initial.error,
  };
  const inboxWaiting = initial.inboxWaiting ?? false;
  const taskRunning = initial.taskRunning ?? false;
  const resultWaiting = initial.resultWaiting ?? false;
  const setMessages = vi.fn(
    (
      update:
        | PlatypusUIMessage[]
        | ((held: PlatypusUIMessage[]) => PlatypusUIMessage[]),
    ) => {
      state.messages =
        typeof update === "function" ? update(state.messages) : update;
    },
  );

  const props = () => ({
    messages: state.messages,
    status: state.status,
    error: state.error,
  });
  const onTurnFinish = vi.fn();
  const onAgentSessionChanged = vi.fn();
  const onMessagesRefused = vi.fn();

  const rendered = renderHook(
    (current: ReturnType<typeof props>) =>
      useAgentSessionTranscript({
        scope: { orgId: "org1", workspaceId: "ws1" },
        agentSessionId: AGENT_SESSION_ID,
        agentSessionUrl: AGENT_SESSION_URL,
        messages: current.messages,
        setMessages,
        status: current.status,
        error: current.error,
        inboxWaiting,
        taskRunning,
        resultWaiting,
        onTurnFinish,
        onMessagesRefused,
        onAgentSessionChanged,
      }),
    { initialProps: props() },
  );

  const rerender = () => rendered.rerender(props());

  return {
    state,
    setMessages,
    onTurnFinish,
    onMessagesRefused,
    onAgentSessionChanged,
    result: rendered.result,
    rerender,
    readLands(data: unknown) {
      read.data = data;
      rerender();
    },
    setStatus(next: ChatStatus, nextError?: Error) {
      state.status = next;
      state.error = nextError;
      rerender();
    },
    through(...statuses: ChatStatus[]) {
      for (const next of statuses) {
        this.setStatus(next, next === "error" ? DROPPED_ERROR : undefined);
      }
    },
  };
}

type Harness = ReturnType<typeof setup>;

const DROPPED_ERROR = new Error("Failed to fetch");
const DROPPED: ChatStatus[] = ["submitted", "streaming", "error"];
const REFUSED: ChatStatus[] = ["submitted", "error"];

function applied(h: Harness, held: PlatypusUIMessage[]) {
  const update = h.setMessages.mock.calls.at(-1)?.[0] as
    ((held: PlatypusUIMessage[]) => PlatypusUIMessage[]) | undefined;
  expect(typeof update).toBe("function");
  return update!(held);
}

function agentSessionRead() {
  const call = read.calls.at(0);
  if (!call) throw new Error("the Session read was never made");
  return call;
}

function pollFor(
  h: Harness,
  row: { status: string } | null | Record<string, unknown>,
) {
  h.readLands(row);
  return read.calls.at(-1)?.config?.refreshInterval;
}

beforeEach(() => {
  resetSharedSpies();
  read.calls = [];
  read.data = undefined;
  read.isLoading = false;
  read.mutate.mockReset();
  read.mutate.mockResolvedValue(undefined);
  writeAtMock.mockReset();
  writeAtMock.mockResolvedValue({
    outcome: "success",
    data: {},
    revalidateKeys: [],
  });
});

describe("the Session detail read", () => {
  it("reads the scoped row through the fetcher that treats a missing row as absence", () => {
    setup();

    expect(agentSessionRead().entity).toBe(`sessions/${AGENT_SESSION_ID}`);
    expect(agentSessionRead().scope).toEqual({
      orgId: "org1",
      workspaceId: "ws1",
    });
    expect(agentSessionRead().config?.fetcher).toBe(optionalFetcher);
  });

  it("leaves focus and reconnect revalidation on", () => {
    setup();

    const { config } = agentSessionRead();
    expect(config?.revalidateOnFocus).toBeUndefined();
    expect(config?.revalidateOnReconnect).toBeUndefined();
  });
});

describe("polling a live run", () => {
  it.each([
    ["submitted", { status: "succeeded" }],
    ["streaming", { status: "succeeded" }],
    ["streaming", { status: "running" }],
    ["submitted", null],
  ] as const)(
    "does not poll while this tab's turn is %s (row %j)",
    (turnStatus, row) => {
      const h = setup({ status: turnStatus });

      expect(pollFor(h, row)).toBe(0);
    },
  );

  it("resumes polling from the read taken when a stream drops", () => {
    read.data = { status: "succeeded", messages: [] };
    const h = setup();
    h.through(...DROPPED);

    expect(read.mutate).toHaveBeenCalledWith();
    expect(pollFor(h, { status: "succeeded" })).toBe(0);
    expect(pollFor(h, { status: "running" })).toBe(TURN_POLL_INTERVAL_MS);
  });

  it("polls a run this tab did not start", () => {
    const h = setup();

    expect(pollFor(h, { status: "running" })).toBe(TURN_POLL_INTERVAL_MS);
  });

  it("keeps re-reading the idle Session every 3 seconds while a Task is running", () => {
    const h = setup({ taskRunning: true });

    expect(pollFor(h, { status: "succeeded" })).toBe(
      AGENT_SESSION_LIST_POLL_INTERVAL_MS,
    );
  });

  it("keeps re-reading the idle Session every 3 seconds while a Task result can start a reply", () => {
    const h = setup({ resultWaiting: true });

    expect(pollFor(h, { status: "succeeded" })).toBe(
      AGENT_SESSION_LIST_POLL_INTERVAL_MS,
    );
  });

  it("does not poll an idle Session once no Task is running", () => {
    const h = setup({ taskRunning: false });

    expect(pollFor(h, { status: "succeeded" })).toBe(0);
  });

  it("keeps polling after a stream drops while the run is still going", () => {
    read.data = { status: "running", messages: [] };
    const h = setup();
    h.through(...DROPPED);

    expect(pollFor(h, { status: "running" })).toBe(TURN_POLL_INTERVAL_MS);
  });

  it("does not poll a turn the server refused", () => {
    const h = setup();
    h.through(...REFUSED);

    expect(pollFor(h, null)).toBe(0);
  });

  it("does not poll an idle Session", () => {
    const h = setup();

    expect(pollFor(h, { status: "succeeded" })).toBe(0);
  });

  it("polls an idle Session while entries are waiting for the next Turn", () => {
    const h = setup({ inboxWaiting: true });

    expect(pollFor(h, { status: "succeeded" })).toBe(TURN_POLL_INTERVAL_MS);
  });

  it("does not poll under this tab's own stream while entries wait", () => {
    const h = setup({ status: "streaming", inboxWaiting: true });

    expect(pollFor(h, { status: "running" })).toBe(0);
  });

  it("keeps reading through an old Session reread until the automatic reply lands", () => {
    const old = [message("u1", "Do it"), message("a1", "Started")];
    read.data = {
      status: "succeeded",
      messages: old,
      automaticRepliesPaused: null,
    };
    const h = setup({ messages: old, resultWaiting: true });

    expect(
      pollFor(h, {
        status: "succeeded",
        messages: old,
        automaticRepliesPaused: null,
      }),
    ).toBe(AGENT_SESSION_LIST_POLL_INTERVAL_MS);

    // why: the reread right after the Task ends still shows the pre-reply state
    h.readLands({
      status: "succeeded",
      messages: old,
      automaticRepliesPaused: null,
    });
    expect(
      pollFor(h, {
        status: "succeeded",
        messages: old,
        automaticRepliesPaused: null,
      }),
    ).toBe(AGENT_SESSION_LIST_POLL_INTERVAL_MS);

    const automatic = {
      id: "auto-1",
      role: "assistant" as const,
      metadata: { automatic: true as const },
      parts: [
        { type: "text" as const, text: "Automatic reply." },
        {
          type: "data-task-result" as const,
          id: "task_result_s1",
          data: {
            agentSessionId: "s1",
            agentName: "Child",
            outcome: "succeeded" as const,
            text: "Task 1 result.",
          },
        },
      ],
    };
    const next = [...old, automatic];
    h.readLands({
      status: "succeeded",
      messages: next,
      automaticRepliesPaused: null,
    });
    expect(applied(h, old)).toBe(next);
    expect(pollFor(h, { status: "succeeded", messages: next })).toBe(
      AGENT_SESSION_LIST_POLL_INTERVAL_MS,
    );
  });

  it("applies new work from a running delegated Session and stops polling when it ends", () => {
    const first = [message("u1", "Do it"), message("a1", "Working")];
    read.data = { status: "running", messages: first };
    const h = setup();

    expect(pollFor(h, { status: "running" })).toBe(TURN_POLL_INTERVAL_MS);
    expect(applied(h, [])).toBe(first);

    const next = [message("u1", "Do it"), message("a1", "Working further")];
    h.readLands({ status: "running", messages: next });
    expect(applied(h, first)).toBe(next);

    h.readLands({ status: "succeeded", messages: next });
    expect(pollFor(h, { status: "succeeded" })).toBe(0);
  });
});

describe("turn completion", () => {
  it("finishes once when this tab's stream stops at ready and the Session read then reaches a terminal status", () => {
    // why: a new Session has no row until the post-stream refresh lands it terminal
    read.data = null;
    const h = setup();

    h.through("submitted", "streaming", "ready");
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);

    h.readLands({ status: "succeeded", messages: [] });
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);

    h.rerender();
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);
  });

  it("finishes once when a new Session's first turn drops and polling sees the end", () => {
    // why: a real first turn has no Session row; starting at running would model a mid-run mount
    read.data = null;
    const h = setup();

    h.through("submitted", "streaming", "error");
    expect(h.onTurnFinish).not.toHaveBeenCalled();

    h.readLands({ status: "running", messages: [] });
    h.readLands({ status: "succeeded", messages: [] });
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);

    h.rerender();
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);
  });

  it("finishes once when a poll saw the run live before the stream dropped", () => {
    read.data = { status: "succeeded", messages: [] };
    const h = setup();

    h.through("submitted", "streaming");
    h.readLands({ status: "running", messages: [] });
    h.through("error");
    expect(h.onTurnFinish).not.toHaveBeenCalled();

    h.readLands({ status: "succeeded", messages: [] });
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);

    h.rerender();
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);
  });

  it("finishes once when a tab arrives mid-run and later observes the terminal row", () => {
    read.data = { status: "running", messages: [] };
    const h = setup();
    expect(h.onTurnFinish).not.toHaveBeenCalled();

    h.readLands({ status: "succeeded", messages: [] });
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);

    h.rerender();
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);
  });

  it("finishes once when Stop leaves the run running through the abort grace", () => {
    read.data = { status: "succeeded", messages: [] };
    const h = setup();
    h.through("submitted", "streaming", "ready");
    h.readLands({ status: "running", messages: [] });
    h.readLands({ status: "cancelled", messages: [] });
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);
  });

  it("finishes once when a focus revalidation lands mid-stream", () => {
    read.data = { status: "succeeded", messages: [] };
    const h = setup();
    h.through("submitted", "streaming");
    h.readLands({ status: "running", messages: [] });
    h.through("ready");
    h.readLands({ status: "succeeded", messages: [] });
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);
  });

  it("finishes a later run after this run's terminal read already landed mid-stream", () => {
    read.data = { status: "succeeded", messages: [] };
    const h = setup();

    h.through("submitted", "streaming");
    h.readLands({ status: "running", messages: [] });
    h.readLands({ status: "succeeded", messages: [] });
    h.through("ready");
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);

    // why: the post-stream refresh returns the same terminal row, so no new read closes the generation
    h.rerender();
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);

    // why: another tab starts a follow-up run in the same Session; this tab only sees it through reads
    h.readLands({ status: "running", messages: [] });
    h.readLands({ status: "succeeded", messages: [] });
    expect(h.onTurnFinish).toHaveBeenCalledTimes(2);
  });

  it("reports exactly one finish when the local turn's first read is the previous run's terminal row", () => {
    read.data = { status: "succeeded", messages: [] };
    const h = setup();

    h.through("submitted", "streaming");
    h.readLands({ status: "succeeded", messages: [] });
    h.through("ready");
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);

    h.readLands({ status: "running", messages: [] });
    h.readLands({ status: "succeeded", messages: [] });
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);
  });

  it("finishes once when a follow-up turn drops after the run ended", () => {
    read.data = { status: "succeeded", messages: [] };
    const h = setup();
    h.through("submitted", "streaming", "error");
    h.readLands({ status: "succeeded", messages: [] });
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);
  });

  it("reports exactly one finish when an errored turn first reads the previous run's terminal row", () => {
    read.data = { status: "succeeded", messages: [] };
    const h = setup();
    h.through("submitted", "streaming", "error");
    h.readLands({ status: "succeeded", messages: [] });
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);

    h.readLands({ status: "running", messages: [] });
    h.readLands({ status: "succeeded", messages: [] });
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);
  });

  it("finishes once when the error edge and a terminal read land in one commit", () => {
    read.data = { status: "succeeded", messages: [] };
    const h = setup();
    h.through("submitted", "streaming");

    // why: a batched render can carry the error transition and a freshly fetched terminal row together
    read.data = { status: "succeeded", messages: [] };
    h.state.status = "error";
    h.state.error = DROPPED_ERROR;
    h.rerender();

    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);
    h.rerender();
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);
  });

  it("finishes a later server-owned turn after polling reported the first", () => {
    read.data = { status: "running", messages: [] };
    const h = setup();
    h.readLands({ status: "succeeded", messages: [] });
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);

    // why: another tab starts a follow-up server turn in the same Session; this tab observes it via revalidation
    h.readLands({ status: "running", messages: [] });
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);

    h.readLands({ status: "succeeded", messages: [] });
    expect(h.onTurnFinish).toHaveBeenCalledTimes(2);

    h.rerender();
    expect(h.onTurnFinish).toHaveBeenCalledTimes(2);
  });

  it("finishes a later server turn after the local Stop wind-down reaches terminal", () => {
    read.data = { status: "succeeded", messages: [] };
    const h = setup();
    h.through("submitted", "streaming", "ready");
    h.readLands({ status: "running", messages: [] });
    h.readLands({ status: "cancelled", messages: [] });
    expect(h.onTurnFinish).toHaveBeenCalledTimes(1);

    // why: the cancelled row closes the reported local run; a new running row is a new server turn
    h.readLands({ status: "running", messages: [] });
    h.readLands({ status: "succeeded", messages: [] });
    expect(h.onTurnFinish).toHaveBeenCalledTimes(2);
  });
});

describe("applying a fetched snapshot", () => {
  it("hydrates an empty transcript from the row", () => {
    const snapshot = [message("u1", "q"), message("a1", "an answer")];
    read.data = { status: "succeeded", messages: snapshot };
    const h = setup();

    expect(applied(h, [])).toBe(snapshot);
  });

  it("refuses a snapshot behind what is on screen", () => {
    read.data = {
      status: "running",
      messages: [message("u1", "q"), message("a1", "the first third")],
    };
    const h = setup();
    h.through(...DROPPED);

    const held = [
      message("u1", "q"),
      message("a1", "the first third and then some more of it"),
    ];
    expect(applied(h, held)).toBe(held);
  });

  it("applies a snapshot that has moved on", () => {
    const snapshot = [
      message("u1", "q"),
      message("a1", "the first third and then the rest of the answer"),
    ];
    read.data = { status: "running", messages: snapshot };
    const h = setup();
    h.through(...DROPPED);

    expect(applied(h, [message("u1", "q"), message("a1", "the first")])).toBe(
      snapshot,
    );
  });

  it("applies an emptied Session", () => {
    read.data = { status: "succeeded", messages: [] };
    const h = setup();

    expect(applied(h, [message("u1", "q")])).toEqual([]);
  });

  it("does not touch the transcript while this tab is streaming", () => {
    read.data = { status: "running", messages: [message("u1", "q")] };
    const h = setup({ status: "streaming" });

    expect(h.setMessages).not.toHaveBeenCalled();
  });

  it("moves from this tab's stream to the next queued Turn without blanking or repeating", () => {
    const u1 = message("u1", "q");
    const a1 = message("a1", "the complete answer");
    read.data = {
      status: "running",
      messages: [u1, message("a1", "the answer")],
    };
    const h = setup({ status: "streaming", messages: [u1, a1] });

    h.setStatus("ready");
    expect(h.setMessages).not.toHaveBeenCalled();

    const next = [
      u1,
      a1,
      message("u2", "queued"),
      message("a2", "next answer"),
    ];
    h.readLands({ status: "running", messages: next });
    expect(applied(h, [u1, a1])).toEqual(next);

    const stale = [u1, a1, message("u2", "queued"), message("a2", "next ans")];
    h.readLands({ status: "running", messages: stale });
    expect(applied(h, next)).toEqual(next);

    const grown = [
      u1,
      a1,
      message("u2", "queued"),
      message("a2", "next answer and more"),
    ];
    h.readLands({ status: "running", messages: grown });
    expect(applied(h, next)).toEqual(grown);
  });
});

describe("writing to the server-owned Transcript", () => {
  it("deletes on the server, then reads the row and Session list back", async () => {
    const h = setup({ messages: [message("u1", "q"), message("a1", "a")] });

    h.result.current.deleteMessage("u1");

    await waitFor(() => expect(read.mutate).toHaveBeenCalled());
    expect(writeAtMock).toHaveBeenCalledWith(
      `${AGENT_SESSION_URL}/messages/u1`,
      {
        method: "DELETE",
      },
    );
    expect(h.onAgentSessionChanged).toHaveBeenCalledTimes(1);
    expect(h.setMessages).not.toHaveBeenCalled();
  });

  it("reports a refused delete and does not re-read", async () => {
    writeAtMock.mockResolvedValue({
      outcome: "conflict",
      message: "A reply is still being written in this Session",
    });
    const h = setup({ messages: [message("u1", "q")] });

    h.result.current.deleteMessage("u1");

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "A reply is still being written in this Session",
      ),
    );
    expect(read.mutate).not.toHaveBeenCalled();
    expect(h.onAgentSessionChanged).not.toHaveBeenCalled();
  });

  it("posts a /compact with its instruction, and sends no message", async () => {
    const h = setup();

    await h.result.current.compact("keep the decisions");

    expect(writeAtMock).toHaveBeenCalledWith(`${AGENT_SESSION_URL}/compact`, {
      method: "POST",
      data: { instruction: "keep the decisions" },
    });
    expect(h.setMessages).not.toHaveBeenCalled();
  });
});

describe("routing a turn error", () => {
  it("recovers a dropped connection to a run that is still going", () => {
    read.data = { status: "running", messages: [] };
    const h = setup();
    h.through(...DROPPED);

    expect(h.result.current.errorTreatment).toBe("recovering");
  });

  it("says nothing once the run has finished behind the drop", () => {
    read.data = { status: "succeeded", messages: [] };
    const h = setup();
    h.through(...DROPPED);

    expect(h.result.current.errorTreatment).toBe("none");
  });

  it("fails a run that reached a terminal failed status", () => {
    read.data = { status: "failed", messages: [] };
    const h = setup();
    h.through(...DROPPED);

    expect(h.result.current.errorTreatment).toBe("failure");
  });

  it("fails a request that never established", () => {
    read.data = { status: "succeeded", messages: [] };
    const h = setup();
    h.through(...REFUSED);

    expect(h.result.current.errorTreatment).toBe("failure");
  });

  it("says nothing at all while a turn is healthy", () => {
    const h = setup();

    expect(h.result.current.errorTreatment).toBe("none");
  });
});

describe("turn establishment", () => {
  it("judges a second turn on its own stream, not an earlier turn's", () => {
    read.data = { status: "succeeded", messages: [] };
    const h = setup();
    h.through("submitted", "streaming", "ready", "submitted", "error");

    expect(h.result.current.errorTreatment).toBe("failure");
  });

  it("keeps the answer while a broken turn sits there", () => {
    read.data = { status: "running", messages: [] };
    const h = setup();
    h.through("submitted", "streaming", "error", "error");

    expect(h.result.current.errorTreatment).toBe("recovering");
  });
});

describe("a refused turn", () => {
  const question = message("u1", "Question");
  const reply = message("a1", "Answer");
  const refused = message("u2", "Refused");

  const serverHas = (row: unknown) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        row === null ? new Response("{}", { status: 404 }) : Response.json(row),
      ),
    );
  const refuse = (held: PlatypusUIMessage[]) => {
    const h = setup();
    h.state.messages = held;
    h.through(...REFUSED);
    return h;
  };

  afterEach(() => vi.unstubAllGlobals());

  it("drops an unsaved message and hands it back", async () => {
    const saved = [question, reply];
    read.data = { status: "succeeded", messages: saved };
    serverHas(read.data);
    const h = refuse([...saved, refused]);

    await waitFor(() =>
      expect(h.onMessagesRefused).toHaveBeenCalledWith([refused]),
    );
    expect(h.state.messages).toEqual(saved);
  });

  it("empties a Session whose first message was refused", async () => {
    read.data = null;
    serverHas(null);
    const h = refuse([refused]);

    await waitFor(() =>
      expect(h.onMessagesRefused).toHaveBeenCalledWith([refused]),
    );
    expect(h.state.messages).toEqual([]);
  });

  it("keeps a message the server saved before the connection dropped", async () => {
    const saved = [question, reply, refused];
    read.data = { status: "succeeded", messages: [question, reply] };
    serverHas({ status: "running", messages: saved });
    const h = refuse(saved);

    await waitFor(() =>
      expect(read.mutate).toHaveBeenCalledWith(expect.anything(), {
        revalidate: false,
      }),
    );
    expect(h.state.messages).toEqual(saved);
    expect(h.onMessagesRefused).not.toHaveBeenCalled();
  });

  it("brings back the reply a refused regenerate removed", async () => {
    read.data = { status: "succeeded", messages: [question, reply] };
    serverHas(read.data);
    const h = refuse([question]);

    await waitFor(() => expect(h.state.messages).toEqual([question, reply]));
    expect(h.onMessagesRefused).not.toHaveBeenCalled();
  });

  it("goes back to the last read when the server can't be reached", async () => {
    read.data = { status: "succeeded", messages: [question, reply] };
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(DROPPED_ERROR));
    const h = refuse([question, reply, refused]);

    await waitFor(() =>
      expect(h.onMessagesRefused).toHaveBeenCalledWith([refused]),
    );
    expect(h.state.messages).toEqual([question, reply]);
  });

  it("leaves the transcript alone once another turn has started", async () => {
    read.data = { status: "succeeded", messages: [question, reply] };
    serverHas(read.data);
    const h = refuse([question, reply, refused]);
    h.setStatus("submitted");
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    expect(h.state.messages).toEqual([question, reply, refused]);
    expect(h.onMessagesRefused).not.toHaveBeenCalled();
  });
});

describe("the run belief", () => {
  it("holds the composer for a dropped stream mid-run", () => {
    read.data = { status: "running", messages: [] };
    const h = setup();
    h.through(...DROPPED);

    expect(h.result.current.runHeldElsewhere).toBe(true);
    expect(h.result.current.effectiveStatus).toBe("streaming");
  });

  it("holds the composer for a tab that arrived mid-run", () => {
    read.data = { status: "running", messages: [] };
    const h = setup();

    expect(h.result.current.runHeldElsewhere).toBe(true);
  });

  it("releases it once the run is over, with no failure on the button", () => {
    read.data = { status: "succeeded", messages: [] };
    const h = setup();
    h.through(...DROPPED);

    expect(h.result.current.runHeldElsewhere).toBe(false);
    expect(h.result.current.effectiveStatus).toBe("ready");
  });

  it("keeps the error reading for a turn that actually failed", () => {
    read.data = { status: "failed", messages: [] };
    const h = setup();
    h.through(...DROPPED);

    expect(h.result.current.effectiveStatus).toBe("error");
  });
});

describe("switching between Alternatives", () => {
  const SWITCH_URL = `${AGENT_SESSION_URL}/active-leaf`;

  const path = (...ids: string[]) => ids.map((id) => message(id, id));
  const original = path("u1", "a1", "u2", "a2", "u3", "a3");
  const edited = path("u1", "a1", "u2b", "a2b");
  const row = (messages: PlatypusUIMessage[]) =>
    alternativesRow(messages, AGENT_SESSION_ID);

  const onScreen = (h: Harness) => h.state.messages.map((m) => m.id);

  function showing(held: PlatypusUIMessage[]) {
    read.data = row(held);
    return setup({ messages: held });
  }

  function deferredWrite() {
    const answers: ((outcome: unknown) => void)[] = [];
    writeAtMock.mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    return {
      answer(outcome: unknown) {
        const next = answers.shift();
        if (!next) throw new Error("no write was in flight");
        next(outcome);
      },
    };
  }

  it("hands each message its position among its Alternatives", () => {
    const h = showing(edited);

    expect(h.result.current.positions.get("u2b")).toEqual({
      index: 1,
      count: 3,
      previousId: "u2",
      nextId: "u2c",
    });
    expect(h.result.current.positions.get("a2b")).toBeUndefined();
  });

  it.each([
    ["a longer path", edited, "u2b", "u2", original],
    ["a shorter path", original, "u2", "u2b", edited],
  ])(
    "switches to %s and is not dragged back by a poll while the switch is pending",
    async (_, from, fromId, targetId, to) => {
      const writes = deferredWrite();
      const h = showing(from);

      act(() => {
        void h.result.current.switchAlternative(fromId, targetId);
      });

      expect(onScreen(h)).toEqual(["u1", "a1", targetId]);
      expect(writeAtMock).toHaveBeenCalledWith(
        SWITCH_URL,
        expect.objectContaining({
          method: "PUT",
          data: { messageId: targetId },
        }),
      );

      h.readLands(row(from));
      expect(onScreen(h)).toEqual(["u1", "a1", targetId]);

      writes.answer({
        outcome: "success",
        data: { messages: to, tree: alternativesTree },
        revalidateKeys: [],
      });
      await waitFor(() => expect(onScreen(h)).toEqual(to.map((m) => m.id)));
      const [update, options] = read.mutate.mock.calls.at(-1)! as [
        (current: unknown) => unknown,
        { revalidate?: boolean } | undefined,
      ];
      expect(options?.revalidate).not.toBe(false);
      expect(update(row(from))).toEqual(row(to));
      expect(h.onAgentSessionChanged).toHaveBeenCalledTimes(1);

      h.readLands(row(edited));
      expect(onScreen(h)).toEqual(edited.map((m) => m.id));
    },
  );

  it("leaves a turn started while the switch was pending alone", async () => {
    const writes = deferredWrite();
    const h = showing(edited);

    act(() => {
      void h.result.current.switchAlternative("u2b", "u2");
    });
    h.setStatus("streaming");
    writes.answer({
      outcome: "success",
      data: { messages: original, tree: alternativesTree },
      revalidateKeys: [],
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(onScreen(h)).toEqual(["u1", "a1", "u2"]);
    expect(read.mutate).not.toHaveBeenCalled();
    expect(h.onAgentSessionChanged).not.toHaveBeenCalled();
  });

  it("reverts and says so when the switch is refused", async () => {
    writeAtMock.mockResolvedValue({
      outcome: "conflict",
      message: "A reply is still being written in this Session",
    });
    const h = showing(edited);

    act(() => {
      void h.result.current.switchAlternative("u2b", "u2");
    });

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "A reply is still being written in this Session",
      ),
    );
    expect(h.state.messages).toBe(edited);
    expect(read.mutate).not.toHaveBeenCalled();
    expect(h.onAgentSessionChanged).not.toHaveBeenCalled();
  });

  it("sends a later switch only once the earlier one has answered, and ends on the later", async () => {
    const writes = deferredWrite();
    const h = showing(original);

    act(() => {
      void h.result.current.switchAlternative("u2", "u2b");
    });
    h.rerender();
    act(() => {
      void h.result.current.switchAlternative("u2b", "u2c");
    });

    expect(writeAtMock).toHaveBeenCalledTimes(1);
    expect(onScreen(h)).toEqual(["u1", "a1", "u2c"]);

    writes.answer({
      outcome: "success",
      data: { messages: edited, tree: alternativesTree },
      revalidateKeys: [],
    });
    await waitFor(() => expect(writeAtMock).toHaveBeenCalledTimes(2));
    expect(writeAtMock).toHaveBeenLastCalledWith(
      SWITCH_URL,
      expect.objectContaining({ data: { messageId: "u2c" } }),
    );
    expect(onScreen(h)).toEqual(["u1", "a1", "u2c"]);

    const last = path("u1", "a1", "u2c");
    writes.answer({
      outcome: "success",
      data: { messages: last, tree: alternativesTree },
      revalidateKeys: [],
    });
    await waitFor(() => expect(read.mutate).toHaveBeenCalled());

    expect(onScreen(h)).toEqual(["u1", "a1", "u2c"]);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("sends only the last of the clicks made while a switch was in flight", async () => {
    const writes = deferredWrite();
    const h = showing(original);

    act(() => {
      void h.result.current.switchAlternative("u2", "u2b");
    });
    h.rerender();
    act(() => {
      void h.result.current.switchAlternative("u2b", "u2c");
    });
    h.rerender();
    act(() => {
      void h.result.current.switchAlternative("u2c", "u2b");
    });

    writes.answer({
      outcome: "success",
      data: { messages: edited, tree: alternativesTree },
      revalidateKeys: [],
    });
    await waitFor(() => expect(writeAtMock).toHaveBeenCalledTimes(2));
    expect(writeAtMock).toHaveBeenLastCalledWith(
      SWITCH_URL,
      expect.objectContaining({ data: { messageId: "u2b" } }),
    );
  });

  it("reverts a run of switches to where the first one started", async () => {
    const writes = deferredWrite();
    const h = showing(original);

    act(() => {
      void h.result.current.switchAlternative("u2", "u2b");
    });
    h.rerender();
    act(() => {
      void h.result.current.switchAlternative("u2b", "u2c");
    });
    writes.answer({ outcome: "error", message: "Request failed" });
    await waitFor(() => expect(writeAtMock).toHaveBeenCalledTimes(2));
    writes.answer({ outcome: "error", message: "Request failed" });

    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(h.state.messages).toBe(original);
  });
});

describe("regenerate and the loading gap", () => {
  function shown(messages: PlatypusUIMessage[]) {
    read.data = alternativesRow(messages, AGENT_SESSION_ID);
    return setup({ messages });
  }

  it("offers Regenerate only from the reply's own parent in the tree", () => {
    const h = shown([message("u1", "q"), message("a1", "a")]);
    expect(h.result.current.parentOf.get("a2b")).toBe("u2b");
    expect(h.result.current.isRegenerable(1)).toBe(true);

    const wrongParent = shown([message("u1", "q"), message("a2b", "a")]);
    expect(wrongParent.result.current.isRegenerable(1)).toBe(false);

    const notInTree = shown([message("u1", "q"), message("a9", "a")]);
    expect(notInTree.result.current.isRegenerable(1)).toBe(true);

    const noReplyToAnswer = shown([message("u1", "q"), message("u2", "q")]);
    expect(noReplyToAnswer.result.current.isRegenerable(1)).toBe(false);
  });

  it("starts pending only until the first messages reach the screen", () => {
    read.isLoading = true;
    const loading = setup();
    expect(loading.result.current.isTranscriptPending).toBe(true);

    read.isLoading = false;
    const arrived = shown([message("u1", "q")]);
    expect(arrived.result.current.isTranscriptPending).toBe(false);

    arrived.readLands(alternativesRow([], AGENT_SESSION_ID));
    arrived.rerender();
    expect(arrived.result.current.isTranscriptPending).toBe(false);
  });
});

describe("transcript stability", () => {
  it("keeps the transcript callbacks stable across renders", () => {
    const h = setup({ messages: [message("u1", "q"), message("a1", "a")] });
    const first = {
      deleteMessage: h.result.current.deleteMessage,
      switchAlternative: h.result.current.switchAlternative,
    };

    h.rerender();

    expect(h.result.current.deleteMessage).toBe(first.deleteMessage);
    expect(h.result.current.switchAlternative).toBe(first.switchAlternative);
  });

  it("keeps the positions map stable while a reply streams", () => {
    read.data = {
      status: "running",
      messages: [],
      tree: [
        { id: "u1", parentId: null },
        { id: "u2", parentId: null },
        { id: "a1", parentId: "u1" },
      ],
    };
    const h = setup({
      messages: [message("u1", "q"), message("a1", "an answer")],
    });
    const first = h.result.current.positions;

    h.state.messages = [
      message("u1", "q"),
      message("a1", "an answer, still streaming"),
    ];
    h.rerender();

    expect(h.result.current.positions).toBe(first);
  });
});
