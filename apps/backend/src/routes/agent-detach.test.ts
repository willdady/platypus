import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  mockSession,
  resetMockDb,
  seedDb,
  type Row,
  type Store,
} from "../test-utils.ts";
import { RUN_HEARTBEAT_STALE_MS } from "../runs/agent-session-run-heartbeat.ts";
import app from "../server.ts";

const orgId = "org-1";
const workspaceId = "ws-1";
const baseUrl = `/organizations/${orgId}/workspaces/${workspaceId}/attachments`;

const world = (rows: Store = {}) =>
  seedDb({
    organization_member: [
      { id: "m1", userId: "user-1", organizationId: orgId, role: "admin" },
    ],
    workspace: [
      { id: workspaceId, organizationId: orgId, ownerId: "user-1" },
      { id: "ws-2", organizationId: orgId, ownerId: "user-1" },
    ],
    agent: [
      {
        id: "agent-1",
        name: "Shared Agent",
        description: "Helps",
        providerId: "p1",
        modelId: "m1",
        workspaceId: null,
        organizationId: orgId,
        archivedAt: null,
      },
    ],
    attachment: [
      {
        id: "att-1",
        workspaceId,
        resourceType: "agent",
        resourceId: "agent-1",
      },
    ],
    ...rows,
  });

const runningSession = (id: string, over: Row = {}): Row => ({
  id,
  workspaceId,
  agentId: "agent-1",
  status: "running",
  runHeartbeatAt: new Date(),
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  ...over,
});

describe("detaching a Shared Agent", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  it.each([
    ["an interactive Session", {}],
    ["an A2A Session", { a2aEndpointId: "ep-1" }],
    ["a Trigger run's Session", { triggerRunId: "tr-1" }],
  ])("is refused with 409 while it is replying in %s here", async (_, over) => {
    mockSession();
    const fake = world({ agent_session: [runningSession("s1", over)] });

    const res = await app.request(`${baseUrl}/agent/agent-1`, {
      method: "DELETE",
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error:
        "This Agent is replying in this Workspace. Stop it or wait until it finishes, then detach it",
    });
    expect(fake.tables.attachment).toHaveLength(1);
  });

  it("is allowed while it is replying only in another Workspace", async () => {
    mockSession();
    const fake = world({
      agent_session: [runningSession("s-other", { workspaceId: "ws-2" })],
    });

    const res = await app.request(`${baseUrl}/agent/agent-1`, {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ message: "Detached" });
    expect(fake.tables.attachment).toEqual([]);
  });

  it("ignores a stale running Session", async () => {
    mockSession();
    const fake = world({
      agent_session: [
        runningSession("s-stale", {
          runHeartbeatAt: new Date(Date.now() - RUN_HEARTBEAT_STALE_MS - 1_000),
        }),
      ],
    });

    const res = await app.request(`${baseUrl}/agent/agent-1`, {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    expect(fake.tables.attachment).toEqual([]);
  });

  it("is refused with 409 while a Trigger here uses it", async () => {
    mockSession();
    const fake = world({
      trigger: [{ id: "t1", workspaceId, agentId: "agent-1", name: "Digest" }],
    });

    const res = await app.request(`${baseUrl}/agent/agent-1`, {
      method: "DELETE",
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error:
        'Cannot detach: this agent is used by 1 trigger ("Digest"). Delete it or switch it to another agent first.',
    });
    expect(fake.tables.attachment).toHaveLength(1);
  });

  it("is allowed while only another Workspace's Trigger uses it", async () => {
    mockSession();
    const fake = world({
      trigger: [
        { id: "t1", workspaceId: "ws-2", agentId: "agent-1", name: "Digest" },
      ],
    });

    const res = await app.request(`${baseUrl}/agent/agent-1`, {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    expect(fake.tables.attachment).toEqual([]);
  });

  it("still removes the Agent's endpoints and pin when detach succeeds", async () => {
    mockSession();
    const fake = world({
      a2a_endpoint: [
        {
          id: "ep-1",
          workspaceId,
          agentId: "agent-1",
          name: "Endpoint",
          description: "Endpoint",
          enabled: true,
        },
      ],
      workspace_agent_pin: [{ workspaceId, agentId: "agent-1" }],
    });

    const res = await app.request(`${baseUrl}/agent/agent-1`, {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    expect(fake.tables.a2a_endpoint).toEqual([]);
    expect(fake.tables.workspace_agent_pin).toEqual([]);
  });
});
