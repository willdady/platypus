import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  mockSession,
  resetMockDb,
  seedDb,
  type Row,
  type Store,
} from "../test-utils.ts";
vi.mock("../runs/run-cancel.ts", () => ({ cancelRun: vi.fn() }));

import app from "../server.ts";

const orgId = "org-1";
const workspaceId = "ws-1";
const baseUrl = `/organizations/${orgId}/workspaces/${workspaceId}/sessions`;

const stored = (
  id: string,
  parentId: string | null,
  role: "user" | "assistant",
  seconds: number,
  extra: Row = {},
): Row => ({
  agentSessionId: "chat-1",
  id,
  parentId,
  role,
  parts: [{ type: "text", text: id }],
  metadata: null,
  deletedAt: null,
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)),
  ...extra,
});

const seedTenant = (rows: Store = {}) =>
  seedDb(
    {
      organization_member: [
        { id: "m1", userId: "user-1", organizationId: orgId, role: "admin" },
      ],
      workspace: [
        { id: workspaceId, organizationId: orgId, ownerId: "user-1" },
      ],
      agent: [
        {
          id: "agent-active",
          workspaceId,
          organizationId: null,
          providerId: "p1",
          name: "Active",
          description: "Helps",
          modelId: "m1",
        },
        {
          id: "agent-archived",
          workspaceId,
          organizationId: null,
          providerId: "p1",
          name: "Archived",
          description: "Helps",
          modelId: "m1",
          archivedAt: new Date("2026-01-01"),
        },
      ],
      ...rows,
    },
    {
      unique: {
        agent_session: [{ name: "agent_session_pkey", columns: ["id"] }],
      },
    },
  );

const json = (method: string, url: string, body?: unknown) =>
  app.request(url, {
    method,
    ...(body === undefined
      ? {}
      : {
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
        }),
  });

describe("an archived Agent's Sessions", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  const seedArchivedSession = (extra: Row = {}) =>
    seedTenant({
      agent_session: [
        {
          id: "chat-1",
          workspaceId,
          agentId: "agent-archived",
          status: "succeeded",
          activeLeafId: "a1",
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          updatedAt: new Date("2026-01-01T00:00:00.000Z"),
          ...extra,
        },
      ],
      agent_session_message: [
        stored("u1", null, "user", 1),
        stored("a1", "u1", "assistant", 2),
      ],
    });

  it("reads with readOnlyReason agent_archived", async () => {
    mockSession();
    seedArchivedSession();

    const res = await app.request(`${baseUrl}/chat-1`);

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      id: "chat-1",
      agentId: "agent-archived",
      readOnlyReason: "agent_archived",
    });
  });

  it("keeps a2a_client as the readOnlyReason when also an A2A Session", async () => {
    mockSession();
    seedArchivedSession({
      a2aEndpointId: "ep-1",
      a2aClientName: "Hermes",
    });

    const res = await app.request(`${baseUrl}/chat-1`);

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      readOnlyReason: "a2a_client",
      a2aClientName: "Hermes",
    });
  });

  it("refuses writes to an archived A2A or Trigger Session with the archived message", async () => {
    mockSession();
    seedTenant({
      agent_session: [
        {
          id: "chat-1",
          workspaceId,
          agentId: "agent-archived",
          status: "succeeded",
          activeLeafId: "a1",
          a2aEndpointId: "ep-1",
          a2aClientName: "Hermes",
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        },
        {
          id: "chat-trigger",
          workspaceId,
          agentId: "agent-archived",
          status: "succeeded",
          triggerRunId: "run-1",
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        },
      ],
      agent_session_message: [
        stored("u1", null, "user", 1),
        stored("a1", "u1", "assistant", 2),
      ],
    });

    for (const path of ["/chat-1/messages/u1", "/chat-trigger/messages/u1"]) {
      const res = await json("DELETE", `${baseUrl}${path}`);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error: "This Session's Agent is archived",
      });
    }

    const turn = await json("POST", `${baseUrl}/chat-1/turns`, {
      trigger: "submit",
      message: {
        id: "u2",
        role: "user",
        parts: [{ type: "text", text: "Hi" }],
      },
      parentId: "a1",
    });
    expect(turn.status).toBe(409);
    expect(await turn.json()).toEqual({
      error: "This Session's Agent is archived",
    });
  });

  it("keeps a Trigger run's readOnlyReason ahead of agent_archived", async () => {
    mockSession();
    seedArchivedSession({ triggerRunId: "run-1" });

    const res = await app.request(`${baseUrl}/chat-1`);

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      readOnlyReason: "trigger_run",
    });
  });

  it("refuses a turn in the Session with the archived message", async () => {
    mockSession();
    seedArchivedSession();

    const res = await json("POST", `${baseUrl}/chat-1/turns`, {
      trigger: "submit",
      message: {
        id: "u2",
        role: "user",
        parts: [{ type: "text", text: "Hi" }],
      },
      parentId: "a1",
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "This Session's Agent is archived",
    });
  });

  it("refuses deleting a message, compacting and switching the active leaf", async () => {
    mockSession();
    seedArchivedSession();

    const message = await json("DELETE", `${baseUrl}/chat-1/messages/u1`);
    expect(message.status).toBe(409);
    expect(await message.json()).toEqual({
      error: "This Session's Agent is archived",
    });

    const compact = await json("POST", `${baseUrl}/chat-1/compact`, {});
    expect(compact.status).toBe(409);
    expect(await compact.json()).toEqual({
      error: "This Session's Agent is archived",
    });

    const leaf = await json("PUT", `${baseUrl}/chat-1/active-leaf`, {
      messageId: "u1",
    });
    expect(leaf.status).toBe(409);
    expect(await leaf.json()).toEqual({
      error: "This Session's Agent is archived",
    });
  });

  it("still stops and deletes the Session", async () => {
    mockSession();
    const fake = seedArchivedSession();

    const cancel = await app.request(`${baseUrl}/chat-1/cancel`, {
      method: "POST",
    });
    expect(cancel.status).toBe(200);

    const remove = await app.request(`${baseUrl}/chat-1`, { method: "DELETE" });
    expect(remove.status).toBe(200);
    expect(fake.tables.agent_session).toEqual([]);
  });

  it("refuses starting a new Session with an archived or unknown Agent the same way", async () => {
    mockSession();
    seedTenant();

    const message = {
      trigger: "submit",
      message: {
        id: "u1",
        role: "user",
        parts: [{ type: "text", text: "Hi" }],
      },
      parentId: null,
    };

    const archived = await json("POST", `${baseUrl}/chat-new-1/turns`, {
      ...message,
      agentId: "agent-archived",
    });
    expect(archived.status).toBe(409);
    expect(await archived.json()).toEqual({ error: "Agent not found" });

    const unknown = await json("POST", `${baseUrl}/chat-new-2/turns`, {
      ...message,
      agentId: "agent-unknown",
    });
    expect(unknown.status).toEqual(archived.status);
    expect(await unknown.json()).toEqual({ error: "Agent not found" });
  });
});
