import { beforeEach, describe, expect, it, vi } from "vitest";
import { Readable } from "node:stream";
import {
  callOkTool,
  callTool,
  resetMockDb,
  seedDb,
  type Row,
} from "../test-utils.ts";
import {
  AGENT_SESSION_TRANSCRIPT_PAGE_MAX_BYTES,
  AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES,
} from "@platypus/schemas";

const { mockStorageGetStream } = vi.hoisted(() => ({
  mockStorageGetStream: vi.fn(),
}));

vi.mock("../storage/index.ts", () => ({
  getStorage: vi.fn(() => ({
    getStream: mockStorageGetStream,
  })),
}));

import { createAgentSessionTools } from "./sessions.ts";
import { capToolResult } from "../services/tool-result.ts";

const orgId = "org-1";
const workspaceId = "ws-1";

const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1, 0, minutes));

const agentSessionRow = (id: string, over: Row = {}): Row => ({
  id,
  workspaceId,
  status: "succeeded",
  activeLeafId: null,
  title: null,
  agentId: null,
  a2aClientName: null,
  triggerRunId: null,
  createdAt: at(0),
  updatedAt: at(0),
  lastTurnAt: at(0),
  ...over,
});

const messageRow = (
  agentSessionId: string,
  id: string,
  parentId: string | null,
  role: "user" | "assistant",
  minute: number,
  parts: unknown[] = [{ type: "text", text: id }],
  over: Row = {},
): Row => ({
  agentSessionId,
  id,
  parentId,
  role,
  parts,
  metadata: null,
  deletedAt: null,
  createdAt: at(minute),
  ...over,
});

const text = (value: string) => ({ type: "text", text: value });

const createTools = (sessionId = "chat-invoking") =>
  createAgentSessionTools(orgId, workspaceId, sessionId);

describe("createAgentSessionTools", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStorageGetStream.mockReset();
    resetMockDb();
  });

  it("offers listSessions and readTranscript", () => {
    expect(Object.keys(createTools())).toEqual([
      "listSessions",
      "readTranscript",
    ]);
  });

  describe("listSessions", () => {
    const seedAgentSessions = () =>
      seedDb({
        agent_session: [
          agentSessionRow("chat-agent", {
            agentId: "agent-1",
            lastTurnAt: at(4),
          }),
          agentSessionRow("chat-adhoc", {
            lastTurnAt: at(3),
          }),
          agentSessionRow("chat-a2a", {
            a2aClientName: "Acme client",
            lastTurnAt: at(2),
          }),
          agentSessionRow("chat-trigger", {
            triggerRunId: "run-1",
            lastTurnAt: at(1),
          }),
          agentSessionRow("chat-other-workspace", {
            workspaceId: "ws-2",
            lastTurnAt: at(9),
          }),
        ],
        agent: [{ id: "agent-1", name: "Researcher" }],
        trigger_run: [{ id: "run-1", triggerId: "trigger-1" }],
        trigger: [{ id: "trigger-1", name: "Nightly" }],
      });

    it("lists only this Workspace's Sessions, newest activity first", async () => {
      seedAgentSessions();

      const result = await callOkTool(createTools().listSessions, {});

      expect(result.sessions.map((agentSession) => agentSession.id)).toEqual([
        "chat-agent",
        "chat-adhoc",
        "chat-a2a",
        "chat-trigger",
      ]);
    });

    it("puts a Session that has never run after every Session that has", async () => {
      seedDb({
        agent_session: [
          agentSessionRow("chat-never-run", { lastTurnAt: null }),
          agentSessionRow("chat-run", { lastTurnAt: at(1) }),
        ],
      });

      const { sessions: agentSessions } = await callOkTool(
        createTools().listSessions,
        {},
      );

      expect(agentSessions.map((agentSession) => agentSession.id)).toEqual([
        "chat-run",
        "chat-never-run",
      ]);
    });

    it("names an Agent, and leaves a Session with no Agent unattributed", async () => {
      seedAgentSessions();

      const { sessions: agentSessions } = await callOkTool(
        createTools().listSessions,
        {},
      );

      expect(
        agentSessions.find((agentSession) => agentSession.id === "chat-agent"),
      ).toMatchObject({
        agentName: "Researcher",
      });
      expect(
        agentSessions.find((agentSession) => agentSession.id === "chat-adhoc"),
      ).not.toHaveProperty("agentName");
    });

    it("marks a Trigger-run Session with its Trigger and run, and an A2A Session with its client", async () => {
      seedAgentSessions();

      const { sessions: agentSessions } = await callOkTool(
        createTools().listSessions,
        {},
      );

      expect(
        agentSessions.find(
          (agentSession) => agentSession.id === "chat-trigger",
        ),
      ).toMatchObject({
        triggerId: "trigger-1",
        triggerRunId: "run-1",
        label: "Nightly · 2026-01-01 00:00 UTC",
      });
      expect(
        agentSessions.find((agentSession) => agentSession.id === "chat-a2a"),
      ).toMatchObject({
        a2aClientName: "Acme client",
      });
      expect(
        agentSessions.find((agentSession) => agentSession.id === "chat-a2a"),
      ).not.toHaveProperty("triggerId");
    });

    it("labels a Session by its last Turn date, falling back to its creation date, and leaves Trigger labels unchanged", async () => {
      seedDb({
        agent_session: [
          agentSessionRow("chat-active", {
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            lastTurnAt: new Date("2026-01-05T12:00:00.000Z"),
            activeLeafId: "m1",
          }),
          agentSessionRow("chat-idle", {
            createdAt: new Date("2026-01-02T12:00:00.000Z"),
            lastTurnAt: null,
            activeLeafId: "m2",
          }),
          agentSessionRow("chat-trigger", {
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            lastTurnAt: new Date("2026-01-09T12:00:00.000Z"),
            triggerRunId: "run-1",
            activeLeafId: "m3",
          }),
        ],
        agent_session_message: [
          messageRow("chat-active", "m1", null, "user", 1, [
            { type: "text", text: "Active task" },
          ]),
          messageRow("chat-idle", "m2", null, "user", 2, [
            { type: "text", text: "Idle task" },
          ]),
        ],
        trigger_run: [
          {
            id: "run-1",
            triggerId: "trigger-1",
            startedAt: new Date("2026-01-03T04:05:00.000Z"),
          },
        ],
        trigger: [{ id: "trigger-1", name: "Nightly" }],
      });

      const { sessions } = await callOkTool(createTools().listSessions, {});

      expect(
        sessions.find((agentSession) => agentSession.id === "chat-active"),
      ).toMatchObject({ label: "2026-01-05 · Active task" });
      expect(
        sessions.find((agentSession) => agentSession.id === "chat-idle"),
      ).toMatchObject({ label: "2026-01-02 · Idle task" });
      expect(
        sessions.find((agentSession) => agentSession.id === "chat-trigger"),
      ).toMatchObject({ label: "Nightly · 2026-01-03 04:05 UTC" });
    });

    it("labels a Session by its stored title, keeping the date", async () => {
      seedDb({
        agent_session: [
          agentSessionRow("chat-titled", {
            title: "Release notes",
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            lastTurnAt: new Date("2026-01-05T12:00:00.000Z"),
            activeLeafId: "m1",
          }),
        ],
        agent_session_message: [
          messageRow("chat-titled", "m1", null, "user", 1, [
            { type: "text", text: "Original first line" },
          ]),
        ],
      });

      const { sessions } = await callOkTool(createTools().listSessions, {});

      expect(
        sessions.find((agentSession) => agentSession.id === "chat-titled"),
      ).toMatchObject({ label: "2026-01-05 · Release notes" });
    });

    it("filters by Agent, Trigger and since", async () => {
      seedAgentSessions();
      const tools = createTools();

      expect(
        (
          await callOkTool(tools.listSessions, { agentId: "agent-1" })
        ).sessions.map((agentSession) => agentSession.id),
      ).toEqual(["chat-agent"]);

      expect(
        (
          await callOkTool(tools.listSessions, { triggerId: "trigger-1" })
        ).sessions.map((agentSession) => agentSession.id),
      ).toEqual(["chat-trigger"]);

      expect(
        (
          await callOkTool(tools.listSessions, {
            since: at(2).toISOString(),
          })
        ).sessions.map((agentSession) => agentSession.id),
      ).toEqual(["chat-agent", "chat-adhoc", "chat-a2a"]);

      expect(
        (
          await callOkTool(tools.listSessions, {
            since: "2026-01-01T05:32:00+05:30",
          })
        ).sessions.map((agentSession) => agentSession.id),
      ).toEqual(["chat-agent", "chat-adhoc", "chat-a2a"]);
    });

    it("accepts the offset timestamp form the timezone tool returns", () => {
      const schema = createTools().listSessions.inputSchema as unknown as {
        safeParse: (value: unknown) => { success: boolean };
      };
      expect(
        schema.safeParse({
          since: "2025-01-07T20:00:00+05:30",
        }).success,
      ).toBe(true);
    });

    it("pages with limit and offset", async () => {
      seedAgentSessions();
      const tools = createTools();

      const first = await callOkTool(tools.listSessions, { limit: 2 });
      const second = await callOkTool(tools.listSessions, {
        limit: 2,
        offset: 2,
      });

      expect(first.sessions.map((agentSession) => agentSession.id)).toEqual([
        "chat-agent",
        "chat-adhoc",
      ]);
      expect(second.sessions.map((agentSession) => agentSession.id)).toEqual([
        "chat-a2a",
        "chat-trigger",
      ]);
    });

    it("leaves out the invoking Session", async () => {
      seedAgentSessions();

      const { sessions: agentSessions } = await callOkTool(
        createTools("chat-agent").listSessions,
        {},
      );

      expect(
        agentSessions.map((agentSession) => agentSession.id),
      ).not.toContain("chat-agent");
    });

    it("includes delegated Sessions, names the Agent that asked on them only, and filters by the Agent that did the work", async () => {
      seedDb({
        agent_session: [
          agentSessionRow("chat-parent", {
            agentId: "agent-1",
            lastTurnAt: at(4),
          }),
          agentSessionRow("chat-delegated", {
            agentId: "agent-2",
            parentAgentSessionId: "chat-parent",
            lastTurnAt: at(3),
          }),
          agentSessionRow("chat-other", {
            agentId: "agent-3",
            lastTurnAt: at(2),
          }),
        ],
        agent: [
          { id: "agent-1", name: "Parent Agent" },
          { id: "agent-2", name: "Child Agent" },
          { id: "agent-3", name: "Other Agent" },
        ],
      });

      const tools = createTools();
      const { sessions: agentSessions } = await callOkTool(
        tools.listSessions,
        {},
      );
      expect(agentSessions.map((agentSession) => agentSession.id)).toEqual([
        "chat-parent",
        "chat-delegated",
        "chat-other",
      ]);
      expect(
        agentSessions.find(
          (agentSession) => agentSession.id === "chat-delegated",
        ),
      ).toMatchObject({
        agentName: "Child Agent",
        delegatedByAgentName: "Parent Agent",
      });
      expect(
        agentSessions.find((agentSession) => agentSession.id === "chat-parent"),
      ).not.toHaveProperty("delegatedByAgentName");
      expect(
        agentSessions.find((agentSession) => agentSession.id === "chat-other"),
      ).not.toHaveProperty("delegatedByAgentName");

      const byChild = await callOkTool(tools.listSessions, {
        agentId: "agent-2",
      });
      expect(byChild.sessions.map((agentSession) => agentSession.id)).toEqual([
        "chat-delegated",
      ]);
      const byParent = await callOkTool(tools.listSessions, {
        agentId: "agent-1",
      });
      expect(byParent.sessions.map((agentSession) => agentSession.id)).toEqual([
        "chat-parent",
      ]);
    });

    it("leaves out the invoking Trigger run's Session", async () => {
      seedAgentSessions();

      const { sessions: agentSessions } = await callOkTool(
        createTools("run-1").listSessions,
        {},
      );

      expect(
        agentSessions.map((agentSession) => agentSession.id),
      ).not.toContain("chat-trigger");
      expect(agentSessions.map((agentSession) => agentSession.id)).toContain(
        "chat-agent",
      );
    });
  });

  describe("readTranscript", () => {
    it("states both page caps on the tool description", () => {
      const description = createTools().readTranscript.description;

      expect(description).toContain(
        `at most ${AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES} messages`,
      );
      expect(description).toContain(
        `${AGENT_SESSION_TRANSCRIPT_PAGE_MAX_BYTES / 1024} KiB`,
      );
    });

    const seedAgentSession = (over: Row = {}, messages: Row[] = []) =>
      seedDb({
        agent_session: [
          agentSessionRow("chat-1", {
            agentId: "agent-1",
            activeLeafId: messages.at(-1)?.id ?? null,
            ...over,
          }),
          agentSessionRow("chat-other-workspace", { workspaceId: "ws-2" }),
        ],
        agent: [{ id: "agent-1", name: "Researcher" }],
        agent_session_message: messages,
      });

    it("is a not-found error for a Session in another Workspace", async () => {
      seedAgentSession();

      const result = await callTool(createTools().readTranscript, {
        agentSessionId: "chat-other-workspace",
      });

      expect(result).toEqual({ error: "Session not found" });
    });

    it("is a not-found error for a Session that does not exist", async () => {
      seedAgentSession();

      const result = await callTool(createTools().readTranscript, {
        agentSessionId: "missing",
      });

      expect(result).toEqual({ error: "Session not found" });
    });

    it("refuses to read its own Session", async () => {
      seedAgentSession();

      const result = await callTool(createTools("chat-1").readTranscript, {
        agentSessionId: "chat-1",
      });

      expect(result).toEqual({
        error: "A Session cannot read its own Transcript.",
      });
    });

    it("refuses to read its own Trigger run's Session", async () => {
      seedAgentSession({ triggerRunId: "run-1" }, [
        messageRow("chat-1", "u1", null, "user", 1),
      ]);

      const result = await callTool(createTools("run-1").readTranscript, {
        agentSessionId: "chat-1",
      });

      expect(result).toEqual({
        error: "A Session cannot read its own Transcript.",
      });
    });

    it("refuses its own Session from a Sub-Agent, which inherits the parent's session", async () => {
      seedAgentSession({}, [messageRow("chat-1", "u1", null, "user", 1)]);

      const subAgentTools = createTools("chat-1");

      expect(
        await callTool(subAgentTools.readTranscript, {
          agentSessionId: "chat-1",
        }),
      ).toEqual({ error: "A Session cannot read its own Transcript." });
      expect(
        (await callOkTool(subAgentTools.listSessions, {})).sessions.map(
          (agentSession) => agentSession.id,
        ),
      ).not.toContain("chat-1");
    });

    it("hides both a delegated task's own Session and its parent's from its Tools", async () => {
      seedDb({
        agent_session: [
          agentSessionRow("chat-parent", { agentId: "agent-1" }),
          agentSessionRow("chat-delegated", {
            agentId: "agent-2",
            parentAgentSessionId: "chat-parent",
            activeLeafId: "m-child",
          }),
          agentSessionRow("chat-sibling", { agentId: "agent-1" }),
        ],
        agent: [
          { id: "agent-1", name: "Parent Agent" },
          { id: "agent-2", name: "Child Agent" },
        ],
        agent_session_message: [
          messageRow("chat-parent", "m-parent", null, "user", 1),
          messageRow("chat-delegated", "m-child", null, "user", 2),
          messageRow("chat-sibling", "m-sibling", null, "user", 3),
        ],
      });

      const delegatedTools = createTools("chat-delegated");

      expect(
        await callTool(delegatedTools.readTranscript, {
          agentSessionId: "chat-delegated",
        }),
      ).toEqual({ error: "A Session cannot read its own Transcript." });
      expect(
        await callTool(delegatedTools.readTranscript, {
          agentSessionId: "chat-parent",
        }),
      ).toEqual({ error: "A Session cannot read its own Transcript." });
      const listed = await callOkTool(delegatedTools.listSessions, {});
      expect(listed.sessions.map((session) => session.id)).toEqual([
        "chat-sibling",
      ]);
    });

    it("names the Session and its Agent in the header", async () => {
      seedAgentSession({}, [messageRow("chat-1", "u1", null, "user", 1)]);

      const result = await callOkTool(createTools().readTranscript, {
        agentSessionId: "chat-1",
      });

      expect(result.session).toMatchObject({
        id: "chat-1",
        label: "2026-01-01 · u1",
        agentName: "Researcher",
        status: "succeeded",
      });
      expect(result.session).not.toHaveProperty("title");
      expect(result.nextCursor).toBeNull();
    });

    it("uses a stored title in the Transcript header label", async () => {
      seedAgentSession(
        {
          title: "Release notes",
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          lastTurnAt: new Date("2026-01-06T12:00:00.000Z"),
        },
        [messageRow("chat-1", "u1", null, "user", 1)],
      );

      const result = await callOkTool(createTools().readTranscript, {
        agentSessionId: "chat-1",
      });

      expect(result.session.label).toBe("2026-01-06 · Release notes");
    });

    it("dates the Transcript header label by the Session's last Turn", async () => {
      seedAgentSession(
        {
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          lastTurnAt: new Date("2026-01-06T12:00:00.000Z"),
        },
        [messageRow("chat-1", "u1", null, "user", 1)],
      );

      const result = await callOkTool(createTools().readTranscript, {
        agentSessionId: "chat-1",
      });

      expect(result.session.label).toBe("2026-01-06 · u1");
    });

    it("names the Agent that delegated a delegated Session, and leaves the field off other Sessions", async () => {
      seedDb({
        agent_session: [
          agentSessionRow("chat-parent", { agentId: "agent-1" }),
          agentSessionRow("chat-delegated", {
            agentId: "agent-2",
            parentAgentSessionId: "chat-parent",
            activeLeafId: "m1",
          }),
          agentSessionRow("chat-plain", {
            agentId: "agent-2",
            activeLeafId: "m2",
          }),
        ],
        agent: [
          { id: "agent-1", name: "Parent Agent" },
          { id: "agent-2", name: "Child Agent" },
        ],
        agent_session_message: [
          messageRow("chat-delegated", "m1", null, "user", 1),
          messageRow("chat-plain", "m2", null, "user", 2),
        ],
      });

      const tools = createTools();
      const delegated = await callOkTool(tools.readTranscript, {
        agentSessionId: "chat-delegated",
      });
      expect(delegated.session).toMatchObject({
        id: "chat-delegated",
        agentName: "Child Agent",
        delegatedByAgentName: "Parent Agent",
      });
      const plain = await callOkTool(tools.readTranscript, {
        agentSessionId: "chat-plain",
      });
      expect(plain.session).not.toHaveProperty("delegatedByAgentName");
    });

    it("names no Agent for a Session with none", async () => {
      seedAgentSession({ agentId: null }, [
        messageRow("chat-1", "u1", null, "user", 1),
      ]);

      const result = await callOkTool(createTools().readTranscript, {
        agentSessionId: "chat-1",
      });

      expect(result.session).not.toHaveProperty("agentName");
    });

    it("reports a running Session's status and what it has persisted so far", async () => {
      seedAgentSession({ status: "running" }, [
        messageRow("chat-1", "u1", null, "user", 1),
      ]);

      const result = await callOkTool(createTools().readTranscript, {
        agentSessionId: "chat-1",
      });

      expect(result.session.status).toBe("running");
      expect(result.messages.map((message) => message.role)).toEqual(["user"]);
    });

    it("walks the Active path across pages, leaving Alternatives out", async () => {
      const messages: Row[] = [];
      let parent: string | null = null;
      for (let i = 0; i < AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES + 1; i++) {
        const id = `m${i}`;
        messages.push(
          messageRow(
            "chat-1",
            id,
            parent,
            i % 2 === 0 ? "user" : "assistant",
            i,
            [text(id)],
          ),
        );
        parent = id;
      }
      messages.push(messageRow("chat-1", "alternative", "m0", "assistant", 99));
      seedAgentSession({ activeLeafId: parent }, messages);

      const tools = createTools();
      const first = await callOkTool(tools.readTranscript, {
        agentSessionId: "chat-1",
      });
      expect(first.messages).toHaveLength(
        AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES,
      );
      expect(first.nextCursor).not.toBeNull();

      const second = await callOkTool(tools.readTranscript, {
        agentSessionId: "chat-1",
        cursor: first.nextCursor!,
      });

      const ids = [...first.messages, ...second.messages].map(
        (message) => (message.parts[0] as { text: string }).text,
      );
      expect(ids).toEqual(
        Array.from(
          { length: AGENT_SESSION_TRANSCRIPT_PAGE_MAX_MESSAGES + 1 },
          (_, i) => String(`m${i}`),
        ),
      );
      expect(ids).not.toContain("alternative");
      expect(second.nextCursor).toBeNull();
    });

    it("ends a page at a message boundary when the byte budget is reached", async () => {
      const chunk = "x".repeat(
        Math.ceil(AGENT_SESSION_TRANSCRIPT_PAGE_MAX_BYTES * 0.6),
      );
      seedAgentSession({}, [
        messageRow("chat-1", "first", null, "user", 1, [text(chunk)]),
        messageRow("chat-1", "second", "first", "assistant", 2, [text(chunk)]),
      ]);

      const tools = createTools();
      const first = await callOkTool(tools.readTranscript, {
        agentSessionId: "chat-1",
      });
      expect(first.messages).toHaveLength(1);
      expect(first.nextCursor).not.toBeNull();

      const second = await callOkTool(tools.readTranscript, {
        agentSessionId: "chat-1",
        cursor: first.nextCursor!,
      });
      expect(second.messages).toHaveLength(1);
      expect((second.messages[0].parts[0] as { text: string }).text).toBe(
        chunk,
      );
      expect(second.nextCursor).toBeNull();
    });

    it("reduces an oversized message and keeps the continuation cursor", async () => {
      const oversized = `Opening of the first message ${'"🦆'.repeat(AGENT_SESSION_TRANSCRIPT_PAGE_MAX_BYTES)}TAIL`;
      seedAgentSession({}, [
        messageRow("chat-1", "large", null, "user", 1, [text(oversized)]),
        messageRow("chat-1", "next", "large", "assistant", 2, [
          text("Next message"),
        ]),
      ]);

      const { readTranscript } = createTools();
      const result = await callOkTool(readTranscript, {
        agentSessionId: "chat-1",
      });

      expect(result.messages).toHaveLength(1);
      const serialized = JSON.stringify(result.messages[0]);
      expect(serialized).toContain("[truncated: transcript message");
      expect(serialized).not.toContain("TAIL");
      expect(Buffer.byteLength(serialized)).toBeLessThanOrEqual(
        AGENT_SESSION_TRANSCRIPT_PAGE_MAX_BYTES,
      );
      expect(result.nextCursor).not.toBeNull();

      const budget = 620;
      const bounded = createAgentSessionTools(
        orgId,
        workspaceId,
        "chat-invoking",
        budget,
      );
      const page = await callOkTool(bounded.readTranscript, {
        agentSessionId: "chat-1",
      });
      expect(JSON.stringify(page).length).toBeLessThanOrEqual(budget);
      expect(page.messages).toHaveLength(1);
      expect((page.messages[0].parts[0] as { text: string }).text).toContain(
        "Opening of the first message",
      );
      expect(page.nextCursor).toBe(result.nextCursor);
      await expect(
        capToolResult(page, "readTranscript", budget),
      ).resolves.toEqual(page);
      const stored = JSON.parse(JSON.stringify(page)) as unknown;
      await expect(
        capToolResult(stored, "readTranscript", budget),
      ).resolves.toEqual(stored);

      const next = await callOkTool(bounded.readTranscript, {
        agentSessionId: "chat-1",
        cursor: page.nextCursor!,
      });
      expect(next.messages[0].parts).toEqual([text("Next message")]);
      expect(next.nextCursor).toBeNull();
    });

    it("reports a budget error without advancing past an unread message", async () => {
      seedAgentSession({}, [
        messageRow("chat-1", "first", null, "user", 1, [text("Already read")]),
        messageRow("chat-1", "large", "first", "assistant", 2, [
          text(`Unread message ${"x".repeat(600)}`),
        ]),
        messageRow("chat-1", "next", "large", "user", 3, [text("Later")]),
      ]);
      const cursor = Buffer.from(
        JSON.stringify({ agentSessionId: "chat-1", afterId: "first" }),
      ).toString("base64url");
      const args = { agentSessionId: "chat-1", cursor };
      const budget = 220;
      const bounded = createAgentSessionTools(
        orgId,
        workspaceId,
        "chat-invoking",
        budget,
      );
      const result = await callTool(bounded.readTranscript, args);
      expect(result).toEqual({ error: "Transcript budget too small" });
      expect(JSON.stringify(result).length).toBeLessThanOrEqual(budget);
      await expect(
        capToolResult(result, "readTranscript", budget),
      ).resolves.toEqual(result);

      const retry = createAgentSessionTools(
        orgId,
        workspaceId,
        "chat-invoking",
        360,
      );
      const page = await callOkTool(retry.readTranscript, args);
      expect((page.messages[0].parts[0] as { text: string }).text).toContain(
        "Unread message",
      );
      expect(page.nextCursor).not.toBe(cursor);
    });

    it("keeps text and tool calls whole, drops reasoning, and replaces files with a placeholder", async () => {
      seedAgentSession({}, [
        messageRow("chat-1", "u1", null, "user", 1, [
          text("Read this"),
          {
            type: "file",
            mediaType: "text/plain",
            filename: "notes.txt",
            url: `data:text/plain;base64,${Buffer.from("hello").toString("base64")}`,
          },
          {
            type: "file",
            mediaType: "image/png",
            filename: "shot.png",
            url: `data:image/png;base64,${Buffer.from("png!").toString("base64")}`,
          },
        ]),
        messageRow("chat-1", "a1", "u1", "assistant", 2, [
          { type: "reasoning", text: "thinking" },
          text("Looking"),
          {
            type: "tool-readTranscript",
            toolCallId: "call-1",
            state: "output-available",
            input: { path: "/notes.txt" },
            output: { content: "hello" },
          },
        ]),
      ]);

      const result = await callOkTool(createTools().readTranscript, {
        agentSessionId: "chat-1",
      });

      expect(result.messages[0].parts).toEqual([
        { type: "text", text: "Read this" },
        {
          type: "file",
          name: "notes.txt",
          mediaType: "text/plain",
          size: 5,
        },
        {
          type: "file",
          name: "shot.png",
          mediaType: "image/png",
          size: 4,
        },
      ]);
      expect(JSON.stringify(result.messages[0].parts)).not.toContain("url");
      expect(result.messages[1].parts).toEqual([
        { type: "text", text: "Looking" },
        {
          type: "tool-call",
          toolName: "readTranscript",
          input: { path: "/notes.txt" },
          output: { content: "hello" },
        },
      ]);
    });

    it("sizes a stored file from its length and closes the stream unread", async () => {
      const stream = Readable.from([Buffer.alloc(7)]);
      mockStorageGetStream.mockResolvedValueOnce({
        stream,
        contentType: "image/png",
        contentLength: 7,
      });
      seedAgentSession({}, [
        messageRow("chat-1", "u1", null, "user", 1, [
          {
            type: "file",
            mediaType: "image/png",
            filename: "shot.png",
            url: "storage://org-1/ws-1/chat-1/u1/0-aaaaaaaa.png",
          },
        ]),
      ]);

      const result = await callOkTool(createTools().readTranscript, {
        agentSessionId: "chat-1",
      });

      expect(result.messages[0].parts).toEqual([
        {
          type: "file",
          name: "shot.png",
          mediaType: "image/png",
          size: 7,
        },
      ]);
      expect(mockStorageGetStream).toHaveBeenCalledWith(
        "org-1/ws-1/chat-1/u1/0-aaaaaaaa.png",
      );
      expect(stream.destroyed).toBe(true);
    });

    it.each([
      ["another Session", "storage://org-1/ws-1/chat-2/u1/0-aaaaaaaa.png"],
      ["another Organization", "storage://org-2/ws-9/chat-1/u1/0-aaaaaaaa.png"],
      ["an invalid key", "storage://org-1/ws-1/chat-1/../../../etc/passwd"],
    ])("never looks up a stored file under %s", async (_label, url) => {
      seedAgentSession({}, [
        messageRow("chat-1", "u1", null, "user", 1, [
          { type: "file", mediaType: "image/png", filename: "x.png", url },
        ]),
      ]);

      const result = await callOkTool(createTools().readTranscript, {
        agentSessionId: "chat-1",
      });

      expect(result.messages[0].parts).toEqual([
        { type: "file", name: "x.png", mediaType: "image/png", size: null },
      ]);
      expect(mockStorageGetStream).not.toHaveBeenCalled();
    });

    it("leaves a stored file's size unknown when storage misses", async () => {
      mockStorageGetStream.mockResolvedValueOnce(null);
      seedAgentSession({}, [
        messageRow("chat-1", "u1", null, "user", 1, [
          {
            type: "file",
            mediaType: "image/png",
            filename: "shot.png",
            url: "storage://org-1/ws-1/chat-1/u1/0-aaaaaaaa.png",
          },
        ]),
      ]);

      const result = await callOkTool(createTools().readTranscript, {
        agentSessionId: "chat-1",
      });

      expect(result.messages[0].parts).toEqual([
        {
          type: "file",
          name: "shot.png",
          mediaType: "image/png",
          size: null,
        },
      ]);
    });

    it("fails the read when storage fails, instead of reporting an unknown size", async () => {
      mockStorageGetStream.mockRejectedValueOnce(new Error("S3 down"));
      seedAgentSession({}, [
        messageRow("chat-1", "u1", null, "user", 1, [
          {
            type: "file",
            mediaType: "image/png",
            filename: "shot.png",
            url: "storage://org-1/ws-1/chat-1/u1/0-aaaaaaaa.png",
          },
        ]),
      ]);

      await expect(
        callTool(createTools().readTranscript, { agentSessionId: "chat-1" }),
      ).rejects.toThrow(/File storage failed while sizing/);
    });

    it("rejects a cursor issued before the upgrade with Invalid cursor", async () => {
      seedAgentSession({}, [messageRow("chat-1", "u1", null, "user", 1)]);

      const oldCursor = Buffer.from(
        JSON.stringify({ chatId: "chat-1", afterId: "u1" }),
      ).toString("base64url");
      const result = await callTool(createTools().readTranscript, {
        agentSessionId: "chat-1",
        cursor: oldCursor,
      });

      expect(result).toEqual({
        error:
          "Invalid cursor. Call readTranscript again without a cursor to start from the beginning.",
      });
    });

    it("rejects a cursor that is not its own", async () => {
      seedAgentSession({}, [messageRow("chat-1", "u1", null, "user", 1)]);

      const result = await callTool(createTools().readTranscript, {
        agentSessionId: "chat-1",
        cursor: "not-a-cursor",
      });

      expect(result).toEqual({
        error:
          "Invalid cursor. Call readTranscript again without a cursor to start from the beginning.",
      });
    });

    it("rejects a cursor belonging to another Session", async () => {
      seedAgentSession({}, [messageRow("chat-1", "u1", null, "user", 1)]);

      const otherCursor = Buffer.from(
        JSON.stringify({ agentSessionId: "chat-2", afterId: "u1" }),
      ).toString("base64url");
      const result = await callTool(createTools().readTranscript, {
        agentSessionId: "chat-1",
        cursor: otherCursor,
      });

      expect(result).toEqual({
        error:
          "Invalid cursor. Call readTranscript again without a cursor to start from the beginning.",
      });
    });

    it("rejects a cursor whose message has left the Active path", async () => {
      seedAgentSession({}, [messageRow("chat-1", "u1", null, "user", 1)]);

      const staleCursor = Buffer.from(
        JSON.stringify({ agentSessionId: "chat-1", afterId: "gone" }),
      ).toString("base64url");
      const result = await callTool(createTools().readTranscript, {
        agentSessionId: "chat-1",
        cursor: staleCursor,
      });

      expect(result).toEqual({
        error:
          "The cursor no longer matches this Session's Active path. Call readTranscript again without a cursor to start from the beginning.",
      });
    });

    it("returns a budget error when a stored page does not fit on replay", async () => {
      const budget = 220;
      const capped = await capToolResult(
        {
          chat: { id: "chat-1", title: "Big", status: "idle" },
          messages: [
            {
              role: "user",
              createdAt: "2026-01-01T00:00:00.000Z",
              parts: [{ type: "text", text: "x".repeat(500) }],
            },
          ],
          nextCursor: "cursor-next",
        },
        "readTranscript",
        budget,
      );

      expect(capped).toEqual({ error: "Transcript budget too small" });
      expect(JSON.stringify(capped).length).toBeLessThanOrEqual(budget);
    });
    it("shows steering as the User's, in place between the parts of a reply", async () => {
      seedAgentSession({}, [
        messageRow("chat-1", "u1", null, "user", 1, [text("question")]),
        messageRow("chat-1", "a1", "u1", "assistant", 2, [
          text("before steer"),
          {
            type: "steering-message",
            id: "entry-1",
            parts: [text("steer words")],
          },
          text("after steer"),
        ]),
      ]);

      const result = await callOkTool(createTools().readTranscript, {
        agentSessionId: "chat-1",
      });

      expect(result.messages.map((message) => message.role)).toEqual([
        "user",
        "assistant",
        "user",
        "assistant",
      ]);
      expect(
        result.messages.map((message) =>
          message.parts.map((part) => (part.type === "text" ? part.text : "")),
        ),
      ).toEqual([
        ["question"],
        ["before steer"],
        ["steer words"],
        ["after steer"],
      ]);
      expect(result.messages[1]?.createdAt).toEqual(
        result.messages[2]?.createdAt,
      );
      expect(result.messages[3]?.createdAt).toEqual(
        result.messages[1]?.createdAt,
      );
    });

    it("shows a task result as the Agent's result, in place between the parts of a reply", async () => {
      seedAgentSession({}, [
        messageRow("chat-1", "u1", null, "user", 1, [text("question")]),
        messageRow("chat-1", "a1", "u1", "assistant", 2, [
          text("before result"),
          {
            type: "data-task-result",
            id: "task_result_child-1",
            data: {
              agentSessionId: "child-1",
              agentName: "Child",
              outcome: "succeeded",
              text: "found it",
            },
          },
          text("after result"),
        ]),
      ]);

      const result = await callOkTool(createTools().readTranscript, {
        agentSessionId: "chat-1",
      });

      expect(result.messages.map((message) => message.role)).toEqual([
        "user",
        "assistant",
        "assistant",
        "assistant",
      ]);
      expect(
        result.messages.map((message) =>
          message.parts.map((part) => (part.type === "text" ? part.text : "")),
        ),
      ).toEqual([
        ["question"],
        ["before result"],
        ['Result from Agent "Child" (succeeded): found it'],
        ["after result"],
      ]);
    });

    it("continues a split reply across a page boundary without losing or repeating a piece", async () => {
      const steeringPart = (id: string, value: string) => ({
        type: "steering-message",
        id,
        parts: [text(value)],
      });
      seedAgentSession({}, [
        messageRow("chat-1", "a1", null, "assistant", 1, [
          text("one"),
          steeringPart("entry-1", "two"),
          text("three"),
          steeringPart("entry-2", "four"),
          text("five"),
        ]),
      ]);
      const budget = 420;
      const tools = createAgentSessionTools(
        orgId,
        workspaceId,
        "chat-invoking",
        budget,
      );
      const seen: Array<{ role: string; text: string }> = [];
      let cursor: string | undefined;
      let pages = 0;
      for (;;) {
        const page = await callOkTool(tools.readTranscript, {
          agentSessionId: "chat-1",
          ...(cursor ? { cursor } : {}),
        });
        for (const message of page.messages) {
          const first = message.parts[0];
          seen.push({
            role: message.role,
            text: first.type === "text" ? first.text : "",
          });
        }
        pages += 1;
        if (!page.nextCursor) break;
        cursor = page.nextCursor;
      }

      expect(pages).toBeGreaterThan(1);
      expect(seen).toEqual([
        { role: "assistant", text: "one" },
        { role: "user", text: "two" },
        { role: "assistant", text: "three" },
        { role: "user", text: "four" },
        { role: "assistant", text: "five" },
      ]);
    });
  });
});
