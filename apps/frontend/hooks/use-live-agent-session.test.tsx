import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import {
  act,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import type { ChatStatus } from "ai";
import type { PlatypusUIMessage } from "@platypus/schemas";
import useSWR, { SWRConfig } from "swr";
import { fetcher } from "@/lib/utils";
import { authMock, jsonResponse, resetSharedSpies } from "@/test/test-utils";
import { agentSessionMessage as message } from "@/test/agent-session-test-fixtures";
import {
  AgentSessionsButton,
  AgentSessionsPanel,
} from "@/components/agent-sessions-panel";
import { useLiveAgentSession } from "./use-live-agent-session";

vi.mock("@/components/auth-provider", () => authMock);
// why: a test sets the stream's status directly; agent-session-streaming.integration.test.tsx runs the real one
vi.mock("@ai-sdk/react", () => ({
  useChat: (options: { messages?: PlatypusUIMessage[] }) => {
    seededMessages = options.messages;
    return { ...stream, setMessages };
  },
}));

const scope = { orgId: "org1", workspaceId: "ws1" };
const agents = [{ id: "agent-2", name: "Research Bot" }];
const WORKSPACE = "http://test/organizations/org1/workspaces/ws1";
const SESSION = `${WORKSPACE}/sessions/session-1`;
const INBOX = `${SESSION}/inbox`;
const TASKS = `${WORKSPACE}/sessions?parentAgentSessionId=session-1&limit=100`;
const ARTIFACT_COUNT = `${WORKSPACE}/artifacts?sourceAgentSessionId=session-1&limit=1`;
const ARTIFACT_PAGE = `${WORKSPACE}/artifacts?sourceAgentSessionId=session-1&limit=100&offset=100`;
const OTHER_ARTIFACTS = `${WORKSPACE}/artifacts?sourceAgentSessionId=session-2`;
const SESSIONS = `${WORKSPACE}/sessions?limit=100`;
const AGENTS = `${WORKSPACE}/agents`;
const USER_FACTS = `${WORKSPACE}/user-facts?limit=100`;
const USER_FACT = `${WORKSPACE}/user-facts/f1`;
const LISTS = [
  ARTIFACT_COUNT,
  ARTIFACT_PAGE,
  OTHER_ARTIFACTS,
  SESSIONS,
  AGENTS,
  USER_FACTS,
  USER_FACT,
];

type Task = { id: string; status: string; requests?: object[] };
type Entry = Record<string, unknown>;

let server: {
  session: Record<string, unknown> | null;
  inbox: Entry[];
  tasks: Task[];
};
let stream: {
  messages: PlatypusUIMessage[];
  status: ChatStatus;
  error: Error | undefined;
};
let reads: string[];
let listsOnPage: readonly string[];
let seededMessages: PlatypusUIMessage[] | undefined;

function answer(url: string) {
  if (url === INBOX) return { results: server.inbox };
  if (url === TASKS) {
    return { results: server.tasks, totalCount: server.tasks.length };
  }
  return server.session;
}

beforeEach(() => {
  resetSharedSpies();
  vi.useFakeTimers();
  server = { session: { status: "succeeded" }, inbox: [], tasks: [] };
  stream = { messages: [], status: "ready", error: undefined };
  reads = [];
  vi.stubGlobal("fetch", (url: string) => {
    reads.push(url);
    const body = answer(url);
    return Promise.resolve(
      body ? jsonResponse(200, body) : jsonResponse(404, {}),
    );
  });
});

afterEach(() => {
  vi.useRealTimers();
});

function ListElsewhereOnPage({ url }: { url: string }) {
  useSWR(url, fetcher);
  return null;
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <SWRConfig value={{ provider: () => new Map() }}>
      {listsOnPage.map((url) => (
        <ListElsewhereOnPage key={url} url={url} />
      ))}
      {children}
    </SWRConfig>
  );
}

function setMessages(
  update:
    PlatypusUIMessage[] | ((held: PlatypusUIMessage[]) => PlatypusUIMessage[]),
) {
  stream.messages =
    typeof update === "function" ? update(stream.messages) : update;
}

async function open({ lists = false } = {}) {
  listsOnPage = lists ? LISTS : [];
  const view = renderHook(
    () => {
      return useLiveAgentSession({
        scope,
        agentSessionId: "session-1",
        agents,
      });
    },
    { wrapper },
  );
  // why: past SWR's 2-second window, where a repeat read is dropped
  await pass(3_000);

  async function pass(milliseconds: number) {
    for (let passed = 0; passed < milliseconds; passed += 500) {
      await act(() => vi.advanceTimersByTimeAsync(500));
      view.rerender();
    }
  }

  return {
    view,
    pass,
    async readsDuring(milliseconds: number) {
      reads = [];
      await pass(milliseconds);
      return {
        session: reads.filter((url) => url === SESSION).length,
        inbox: reads.filter((url) => url === INBOX).length,
        tasks: reads.filter((url) => url === TASKS).length,
      };
    },
    async setStatus(status: ChatStatus) {
      stream.status = status;
      if (status === "error") stream.error = new Error("Failed to fetch");
      view.rerender();
      await act(() => vi.advanceTimersByTimeAsync(0));
    },
  };
}

function NewSessionWithTray() {
  const { turnInFlight } = useLiveAgentSession({
    scope,
    agentSessionId: "session-1",
    agents,
  });
  return (
    <>
      <AgentSessionsButton
        scope={scope}
        agentId="agent-2"
        agentSessionId="session-1"
        turnInFlight={turnInFlight}
        pressed={false}
        onClick={() => {}}
      />
      <AgentSessionsPanel
        scope={scope}
        agentId="agent-2"
        agentSessionId="session-1"
        isNewSession={server.session === null}
        turnInFlight={turnInFlight}
        onClose={() => {}}
      />
    </>
  );
}

function userEntry(id: string): Entry {
  return { id, kind: "user", state: "waiting", delivery: "queue", parts: [] };
}

function resultEntry(outcome = "succeeded"): Entry {
  return {
    id: "task_result_task-1",
    kind: "task_result",
    state: "waiting",
    delivery: null,
    parts: [],
    taskAgentSessionId: "task-1",
    taskOutcome: outcome,
    taskTurnId: null,
    taskRequests: null,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

function delegating(id: string, taskId: string): PlatypusUIMessage {
  return {
    ...message(id, "Started"),
    role: "assistant",
    metadata: { delegatedSessions: { [`call-${taskId}`]: taskId } },
  };
}

const IDLE = { session: 0, inbox: 0, tasks: 0 };

describe("re-reading on a timer", () => {
  it("reads each thing once when an idle Session opens, then nothing", async () => {
    const session = await open();

    expect(reads.sort()).toEqual([SESSION, INBOX, TASKS].sort());
    expect(await session.readsDuring(12_000)).toEqual(IDLE);
  });

  it("follows a run it did not start until that run ends", async () => {
    server.session = { status: "running" };
    const session = await open();
    expect(session.view.result.current.turnInFlight).toBe(true);
    expect(await session.readsDuring(12_000)).toEqual({ ...IDLE, session: 6 });

    server.session = { status: "succeeded" };
    await session.pass(3_000);
    expect(session.view.result.current.turnInFlight).toBe(false);
    expect(await session.readsDuring(12_000)).toEqual(IDLE);
  });

  it("starts when an idle Session goes live", async () => {
    const session = await open();
    server.session = { status: "running" };
    act(() => session.view.result.current.refreshAgentSession());

    expect((await session.readsDuring(12_000)).session).toBe(6);
  });

  it.each(["submitted", "streaming"] as const)(
    "reads nothing under this tab's own %s reply",
    async (status) => {
      server = {
        session: { status: "running" },
        inbox: [userEntry("one")],
        tasks: [],
      };
      stream.status = status;
      const session = await open();

      expect(await session.readsDuring(12_000)).toEqual(IDLE);
    },
  );

  it("takes over when this tab's stream drops while the run goes on", async () => {
    server.session = { status: "running" };
    const session = await open();
    await session.setStatus("submitted");
    await session.setStatus("streaming");
    await session.setStatus("error");
    await session.pass(3_000);

    expect((await session.readsDuring(12_000)).session).toBe(6);
  });

  it("reads the Session and Inbox while a message waits", async () => {
    server.inbox = [userEntry("one")];
    const session = await open();

    expect(await session.readsDuring(12_000)).toEqual({
      session: 6,
      inbox: 6,
      tasks: 0,
    });
  });

  it("reads the Inbox of a delegated Session that runs, whose parent Agent may write to it", async () => {
    server.session = {
      status: "running",
      delegatedBy: { agentName: "Planner" },
    };
    const opened = await open();
    expect((await opened.readsDuring(6_000)).inbox).toBe(3);
  });

  it("shows a request that waits between two Turns as a running Task, with what was added to it", async () => {
    const request = (id: string, status: string, joined?: true) => ({
      messageId: id,
      turnId: status === "waiting" ? null : "turn-1",
      toolCallId: id,
      status,
      task: id,
      joined,
    });
    server.tasks = [
      {
        id: "between",
        status: "succeeded",
        requests: [
          request("old", "succeeded"),
          request("late", "waiting"),
          request("later", "waiting"),
        ],
      },
      {
        id: "working",
        status: "running",
        requests: [
          request("first", "running"),
          request("read", "running", true),
        ],
      },
    ];
    const opened = await open();
    expect(opened.view.result.current.tasks.runningTasks).toMatchObject([
      {
        agentSessionId: "between",
        task: "late",
        waiting: true,
        added: [{ task: "later", waiting: true }],
      },
      {
        agentSessionId: "working",
        id: "turn-1",
        task: "first",
        added: [{ task: "read", waiting: false }],
      },
    ]);
    server.tasks = [server.tasks[0]];
    expect((await opened.readsDuring(6_000)).tasks).toBeGreaterThan(0);
  });

  it("reads everything every 3 seconds while a Task runs", async () => {
    server.tasks = [{ id: "task-1", status: "running" }];
    const session = await open();

    expect(await session.readsDuring(12_000)).toEqual({
      session: 4,
      inbox: 4,
      tasks: 4,
    });
  });

  it("reads the Session and Inbox while a Task's result can start a reply", async () => {
    server.session = { status: "succeeded", automaticRepliesPaused: null };
    server.inbox = [resultEntry()];
    stream.messages = [delegating("a1", "task-1")];
    const session = await open();

    expect(await session.readsDuring(12_000)).toEqual({
      session: 4,
      inbox: 4,
      tasks: 0,
    });
  });

  it.each([
    ["automatic replies are paused", { automaticRepliesPaused: "limit" }, ""],
    ["the Task was stopped", {}, "stopped"],
    [
      "the last run failed after the result",
      { status: "failed", lastActiveAt: "2026-01-02T00:00:00.000Z" },
      "",
    ],
  ])("reads nothing for a waiting result when %s", async (_, row, outcome) => {
    server.session = { status: "succeeded", ...row };
    server.inbox = [resultEntry(outcome || undefined)];
    stream.messages = [delegating("a1", "task-1")];
    const session = await open();

    expect(await session.readsDuring(12_000)).toEqual(IDLE);
  });

  it("keeps reading for a result newer than the failed run", async () => {
    server.session = {
      status: "failed",
      lastActiveAt: "2025-12-31T00:00:00.000Z",
    };
    server.inbox = [resultEntry()];
    stream.messages = [delegating("a1", "task-1")];
    const session = await open();

    expect((await session.readsDuring(12_000)).session).toBe(4);
  });
});

describe("re-reading when something happens", () => {
  it("reads a brand-new Session once its first reply streams", async () => {
    server.session = null;
    const session = await open();
    server.session = { status: "running" };
    reads = [];
    await session.setStatus("submitted");
    expect(reads).toEqual([]);

    await session.setStatus("streaming");
    expect(reads).toContain(SESSION);
  });

  it("shows a new Session under Replying now when its first reply starts streaming", async () => {
    server.session = null;
    const savedRow = {
      id: "session-1",
      status: "running",
      labelText: "New session",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      lastActiveAt: "2026-01-01T00:00:00.000Z",
    };
    const emptyList = { results: [], totalCount: 0 };
    let saved = false;
    const sessionsPath = `${new URL(WORKSPACE).pathname}/sessions`;
    vi.stubGlobal("fetch", (url: string) => {
      reads.push(url);
      if (url === INBOX)
        return Promise.resolve(jsonResponse(200, { results: [] }));
      if (url === TASKS) return Promise.resolve(jsonResponse(200, emptyList));
      if (url === SESSION)
        return Promise.resolve(
          server.session
            ? jsonResponse(200, server.session)
            : jsonResponse(404, {}),
        );
      const parsed = new URL(url);
      if (parsed.pathname === sessionsPath) {
        const interactive = parsed.searchParams.get("kind") === "interactive";
        return Promise.resolve(
          jsonResponse(
            200,
            saved && interactive
              ? { results: [savedRow], totalCount: 1 }
              : emptyList,
          ),
        );
      }
      return Promise.resolve(jsonResponse(404, {}));
    });
    const cache = new Map();
    const config = { provider: () => cache, dedupingInterval: 0 };
    const rendered = () => (
      <SWRConfig value={config}>
        <NewSessionWithTray />
      </SWRConfig>
    );
    const view = render(rendered());
    const pass = async (milliseconds: number) => {
      for (let passed = 0; passed < milliseconds; passed += 500) {
        await act(() => vi.advanceTimersByTimeAsync(500));
        view.rerender(rendered());
      }
    };
    await pass(3_000);
    expect(reads).toContain(
      `${WORKSPACE}/sessions?agentId=agent-2&kind=interactive&limit=30&offset=0`,
    );
    expect(
      screen.getByRole("button", { name: "Sessions with this agent, 0" }),
    ).toBeInTheDocument();

    const setStatus = async (status: ChatStatus) => {
      stream.status = status;
      view.rerender(rendered());
      await act(() => vi.advanceTimersByTimeAsync(0));
    };
    reads = [];
    await setStatus("submitted");
    await pass(500);
    expect(reads).toContain(
      `${WORKSPACE}/sessions?agentId=agent-2&kind=interactive&limit=1`,
    );
    expect(
      screen.getByRole("button", { name: "Sessions with this agent, 0" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("list", { name: "Replying now" }),
    ).not.toBeInTheDocument();

    saved = true;
    server.session = { status: "running" };
    await setStatus("streaming");
    await pass(500);

    const replying = screen.getByRole("list", { name: "Replying now" });
    expect(
      within(replying).getByRole("link", { name: /New session/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sessions with this agent, 1" }),
    ).toBeInTheDocument();
  });

  it("reads the Session as soon as its last waiting message is claimed", async () => {
    server.inbox = [userEntry("one")];
    const session = await open();
    server.inbox = [];
    reads = [];
    act(() => session.view.result.current.inbox.refresh());
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(reads).toEqual([INBOX, SESSION]);
  });

  it.each([
    ["ends", []],
    ["ends as another starts", [{ id: "task-2", status: "running" }]],
  ])("reads the Inbox and Session when a Task %s", async (_, started) => {
    server.tasks = [{ id: "task-1", status: "running" }];
    const session = await open();
    server.tasks = [{ id: "task-1", status: "succeeded" }, ...started];
    reads = [];
    await act(() => session.view.result.current.tasks.refresh());

    expect(reads).toEqual([TASKS, INBOX, SESSION]);
  });

  it("reads the Tasks again when the Transcript names a new one", async () => {
    stream.messages = [delegating("a1", "task-1")];
    const session = await open();
    stream.messages = [...stream.messages, delegating("a2", "task-2")];

    expect((await session.readsDuring(500)).tasks).toBe(1);
  });

  it("reads everything when this tab's reply finishes", async () => {
    server.session = { status: "running" };
    stream.status = "streaming";
    const session = await open();
    server.session = { status: "succeeded" };
    reads = [];
    await session.setStatus("ready");

    // why: the Session list refresh matches the Tasks list too, so Tasks is read twice
    expect(reads.sort()).toEqual([SESSION, INBOX, TASKS, TASKS].sort());
  });
});

describe("refreshing the lists shown elsewhere", () => {
  const listReads = () => LISTS.filter((url) => reads.includes(url));

  it("refreshes nothing when an idle Session opens", async () => {
    await open({ lists: true });

    expect(reads.filter((url) => LISTS.includes(url))).toHaveLength(
      LISTS.length,
    );
  });

  it("refreshes Agents as a reply starts, and the Session list as it starts streaming and ends", async () => {
    const session = await open({ lists: true });
    const during = async (status: ChatStatus) => {
      reads = [];
      await session.setStatus(status);
      return listReads();
    };

    expect(await during("submitted")).toEqual([AGENTS]);
    await session.pass(3_000);
    expect(await during("streaming")).toEqual([SESSIONS, AGENTS]);
    await session.pass(3_000);
    expect(await during("ready")).toEqual([
      ARTIFACT_COUNT,
      ARTIFACT_PAGE,
      SESSIONS,
      AGENTS,
    ]);
  });

  it("refreshes the Session list when a message is deleted", async () => {
    const session = await open({ lists: true });
    reads = [];
    act(() => session.view.result.current.deleteMessage("u1"));
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(listReads()).toEqual([SESSIONS]);
  });

  it.each(["rememberFact", "forgetFact"])(
    "refreshes User facts once when %s finishes",
    async (name) => {
      const session = await open({ lists: true });
      const fact = (state: string) =>
        ({
          id: "a1",
          role: "assistant",
          parts: [{ type: `tool-${name}`, toolCallId: "call-1", state }],
        }) as unknown as PlatypusUIMessage;
      const showing = async (state: string) => {
        reads = [];
        stream.messages = [fact(state)];
        await session.pass(3_000);
        return listReads();
      };

      expect(await showing("input-available")).toEqual([]);
      expect(await showing("output-available")).toEqual([USER_FACTS]);
      expect(await showing("output-available")).toEqual([]);
    },
  );
});

it("starts the stream from the Transcript already read", async () => {
  const stored = [message("u1", "Do it"), message("a1", "Done")];
  server.session = { status: "succeeded", messages: stored };
  await open();

  expect(seededMessages).toEqual(stored);
});

it("shows an automatic reply that starts from a waiting result", async () => {
  const before = [message("u1", "Do it"), delegating("a1", "task-1")];
  server.session = { status: "succeeded", messages: before };
  server.inbox = [resultEntry()];
  const session = await open();
  expect(stream.messages).toEqual(before);

  const after = [...before, delegating("a2", "task-9")];
  server.session = { status: "succeeded", messages: after };
  server.inbox = [];
  await session.pass(3_500);

  expect(stream.messages).toEqual(after);
});

it("leaves out of the waiting list a message the reply has already read", async () => {
  server.inbox = [userEntry("read"), userEntry("unread")];
  stream.messages = [
    {
      ...message("a1", "Reply"),
      role: "assistant",
      parts: [{ type: "steering-message", id: "read", parts: [] }],
    } as unknown as PlatypusUIMessage,
  ];
  const session = await open();

  expect(
    session.view.result.current.inbox.waitingEntries.map((entry) => entry.id),
  ).toEqual(["unread"]);
});

it("reports waiting messages and running tasks that failed to load", async () => {
  const answered = globalThis.fetch as unknown as (
    url: string,
  ) => Promise<Response>;
  vi.stubGlobal("fetch", (url: string) =>
    url === INBOX || url === TASKS
      ? Promise.resolve(jsonResponse(500, {}))
      : answered(url),
  );
  const { result } = (await open()).view;

  expect(result.current.inbox.loadError).toBeTruthy();
  expect(result.current.tasks.loadError).toBeTruthy();
});
