import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  mockSession,
  resetMockDb,
  seedDb,
  type Row,
  type Store,
} from "../test-utils.ts";
import app from "../server.ts";

vi.mock("../runs/run-cancel.ts", () => ({ cancelRun: vi.fn() }));

const orgId = "org-1";
const workspaceId = "ws-1";
const wsBase = `/organizations/${orgId}/workspaces/${workspaceId}/agents`;
const sessionsBase = `/organizations/${orgId}/workspaces/${workspaceId}/sessions`;
const artifactsBase = `/organizations/${orgId}/workspaces/${workspaceId}/artifacts`;

const sharedAgent = (id: string, name: string, over: Row = {}): Row => ({
  id,
  name,
  description: "Helps",
  instructions: "TOP SECRET INSTRUCTIONS",
  workspaceId: null,
  organizationId: orgId,
  providerId: "p1",
  modelId: "secret-model",
  toolSetIds: ["secret-tool"],
  skillIds: ["secret-skill"],
  subAgentIds: [],
  avatarKey: null,
  avatarColor: 0,
  archivedAt: null,
  ...over,
});

const workspaceAgent = (id: string, name: string, over: Row = {}): Row => ({
  ...sharedAgent(id, name, over),
  workspaceId,
  organizationId: null,
});

const session = (id: string, agentId: string, over: Row = {}): Row => ({
  id,
  workspaceId,
  agentId,
  status: "succeeded",
  triggerRunId: null,
  a2aEndpointId: null,
  a2aTokenId: null,
  a2aClientName: null,
  activeLeafId: "u1",
  memorySnapshot: null,
  lastTurnAt: null,
  runHeartbeatAt: new Date("2026-01-01T00:00:00.000Z"),
  runClaim: null,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  ...over,
});

const world = (rows: Store = {}) =>
  seedDb({
    organization_member: [
      { id: "m1", userId: "user-1", organizationId: orgId, role: "admin" },
    ],
    workspace: [
      { id: workspaceId, organizationId: orgId, ownerId: "user-1" },
      { id: "ws-2", organizationId: orgId, ownerId: "user-1" },
    ],
    provider: [
      {
        id: "p1",
        workspaceId,
        organizationId: null,
        name: "Primary",
        modelIds: [{ id: "secret-model" }],
      },
    ],
    agent: [
      sharedAgent("det-interactive", "Alpha Detached", {
        avatarKey: "agents/det-interactive/a.webp",
      }),
      sharedAgent("det-a2a", "Beta A2A"),
      workspaceAgent("ws-archived", "Delta Archived", {
        archivedAt: new Date("2026-01-01"),
      }),
      sharedAgent("det-archived", "Gamma Archived Detached", {
        archivedAt: new Date("2026-01-01"),
      }),
      sharedAgent("det-none", "No Sessions"),
      sharedAgent("det-trigger", "Trigger Only"),
      sharedAgent("attached", "Attached"),
      sharedAgent("det-artifact-only", "Artifact Only"),
      sharedAgent("foreign", "Foreign", { organizationId: "org-2" }),
    ],
    attachment: [
      {
        id: "att-attached",
        workspaceId,
        resourceType: "agent",
        resourceId: "attached",
      },
    ],
    agent_session: [
      session("s-interactive", "det-interactive"),
      session("s-a2a", "det-a2a", {
        a2aEndpointId: "ep-1",
        a2aClientName: "Hermes",
      }),
      session("s-archived-detached", "det-archived"),
      session("s-attached", "attached"),
      session("s-foreign", "foreign"),
      session("s-trigger", "det-trigger", { triggerRunId: "tr-1" }),
      session("s-other-workspace", "det-none", { workspaceId: "ws-2" }),
    ],
    agent_session_message: [
      {
        agentSessionId: "s-interactive",
        id: "u1",
        parentId: null,
        role: "user",
        parts: [{ type: "text", text: "Hello" }],
        metadata: null,
        deletedAt: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    ],
    artifact: [
      {
        id: "artifact-1",
        workspaceId,
        sourceAgentSessionId: "s-interactive",
        createdByAgentId: "det-interactive",
        title: "Plan",
        type: "markdown",
        language: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      },
      {
        id: "artifact-orphan",
        workspaceId,
        sourceAgentSessionId: null,
        createdByAgentId: "det-artifact-only",
        title: "Orphan Plan",
        type: "markdown",
        language: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    ],
    artifact_version: [
      {
        id: "v1",
        artifactId: "artifact-1",
        version: 1,
        content: "Body",
        author: "agent",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      },
      {
        id: "v-orphan",
        artifactId: "artifact-orphan",
        version: 1,
        content: "Orphan body",
        author: "agent",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    ],
    ...rows,
  });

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

const keysOf = (value: object) => Object.keys(value).sort();

describe("detached Shared Agents", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  it("lists detached Agents with interactive or A2A Sessions, including archived ones, and nothing else", async () => {
    mockSession();
    world();

    const res = await json("GET", `${wsBase}?archived=true`);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { results: Row[] };
    expect(body.results.map((a) => [a.id, a.name, a.reason])).toEqual([
      ["det-interactive", "Alpha Detached", "detached"],
      ["det-a2a", "Beta A2A", "detached"],
      ["ws-archived", "Delta Archived", "archived"],
      ["det-archived", "Gamma Archived Detached", "detached"],
    ]);
    expect(keysOf(body.results[0] ?? {})).toEqual([
      "avatarColor",
      "avatarUrl",
      "id",
      "name",
      "reason",
    ]);
    expect(keysOf(body.results[1] ?? {})).toEqual([
      "avatarColor",
      "id",
      "name",
      "reason",
    ]);
    for (const row of body.results) {
      expect(row).not.toHaveProperty("description");
      expect(row).not.toHaveProperty("instructions");
      expect(row).not.toHaveProperty("providerId");
      expect(row).not.toHaveProperty("modelId");
      expect(row).not.toHaveProperty("toolSetIds");
      expect(row).not.toHaveProperty("skillIds");
      expect(row).not.toHaveProperty("subAgentIds");
      expect(row).not.toHaveProperty("archivedAt");
    }
  });

  it("leaves the Organization's archived list unchanged", async () => {
    mockSession();
    world();

    const res = await json(
      "GET",
      `/organizations/${orgId}/agents?archived=true`,
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { results: Row[] };
    expect(body.results.map((a) => [a.id, a.reason])).toEqual([
      ["det-archived", "archived"],
    ]);
  });

  it("hides detached Agents from every other Workspace Agent response and keeps their settings out of Sessions and Artifacts", async () => {
    mockSession();
    world();

    const active = await json("GET", wsBase);
    expect(active.status).toBe(200);
    const activeBody = (await active.json()) as { results: Row[] };
    expect(activeBody.results.map((a) => a.id)).toEqual(["attached"]);

    for (const id of ["det-interactive", "det-archived", "det-a2a"]) {
      expect((await json("GET", `${wsBase}/${id}`)).status).toBe(404);
    }

    const detail = await json("GET", `${sessionsBase}/s-interactive`);
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as Row;
    expect(detailBody).toMatchObject({
      id: "s-interactive",
      agentId: "det-interactive",
      readOnlyReason: "agent_detached",
    });
    expect(JSON.stringify(detailBody)).not.toContain("TOP SECRET");
    expect(JSON.stringify(detailBody)).not.toContain("secret-model");
    expect(JSON.stringify(detailBody)).not.toContain("secret-tool");

    const list = await json("GET", `${sessionsBase}?agentId=det-interactive`);
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({
      results: [{ id: "s-interactive", agentId: "det-interactive" }],
    });

    const artifact = await json("GET", `${artifactsBase}/artifact-1`);
    expect(artifact.status).toBe(200);
    const artifactBody = (await artifact.json()) as {
      artifact: Row;
    };
    expect(artifactBody.artifact).toMatchObject({
      createdByAgentId: "det-interactive",
      createdByAgentName: "Alpha Detached",
    });
    expect(JSON.stringify(artifactBody)).not.toContain("TOP SECRET");
    expect(JSON.stringify(artifactBody)).not.toContain("secret-model");
    expect(JSON.stringify(artifactBody)).not.toContain("secret-tool");

    const artifacts = await json("GET", artifactsBase);
    expect(artifacts.status).toBe(200);
    const artifactsBody = (await artifacts.json()) as { results: Row[] };
    expect(
      artifactsBody.results.find((row) => row.id === "artifact-1"),
    ).toMatchObject({
      createdByAgentId: "det-interactive",
      createdByAgentName: "Alpha Detached",
    });
    expect(
      artifactsBody.results.find((row) => row.id === "artifact-orphan"),
    ).toMatchObject({
      createdByAgentId: "det-artifact-only",
      createdByAgentName: "Artifact Only",
    });

    const orphan = await json("GET", `${artifactsBase}/artifact-orphan`);
    expect(orphan.status).toBe(200);
    expect(await orphan.json()).toMatchObject({
      artifact: {
        createdByAgentId: "det-artifact-only",
        createdByAgentName: "Artifact Only",
      },
    });
  });

  it("orders readOnlyReason as a2a_client, trigger_run, agent_detached, agent_archived", async () => {
    mockSession();
    world();

    const reasonOf = async (id: string) => {
      const res = await json("GET", `${sessionsBase}/${id}`);
      expect(res.status).toBe(200);
      return ((await res.json()) as Row).readOnlyReason;
    };

    expect(await reasonOf("s-a2a")).toBe("a2a_client");
    expect(await reasonOf("s-trigger")).toBe("trigger_run");
    expect(await reasonOf("s-interactive")).toBe("agent_detached");
    expect(await reasonOf("s-archived-detached")).toBe("agent_detached");
  });

  it("refuses every other write to a detached Agent's Session with 409", async () => {
    mockSession();
    world();

    const message = await json(
      "DELETE",
      `${sessionsBase}/s-interactive/messages/u1`,
    );
    expect(message.status).toBe(409);
    expect(await message.json()).toEqual({
      error: "This Session's Agent is no longer attached to this Workspace",
    });

    const compact = await json(
      "POST",
      `${sessionsBase}/s-interactive/compact`,
      {},
    );
    expect(compact.status).toBe(409);
    expect(await compact.json()).toEqual({
      error: "This Session's Agent is no longer attached to this Workspace",
    });

    const leaf = await json(
      "PUT",
      `${sessionsBase}/s-interactive/active-leaf`,
      {
        messageId: "u1",
      },
    );
    expect(leaf.status).toBe(409);
    expect(await leaf.json()).toEqual({
      error: "This Session's Agent is no longer attached to this Workspace",
    });

    const turn = await json("POST", `${sessionsBase}/s-interactive/turns`, {
      trigger: "submit",
      message: {
        id: "u2",
        role: "user",
        parts: [{ type: "text", text: "Hi" }],
      },
      parentId: "u1",
    });
    expect(turn.status).toBe(409);
    expect(await turn.json()).toEqual({
      error: "This Session's Agent is no longer attached to this Workspace",
    });
  });

  it("lets a detached Agent's Session be read, stopped and deleted", async () => {
    mockSession();
    const fake = world();

    const read = await json("GET", `${sessionsBase}/s-interactive`);
    expect(read.status).toBe(200);

    const cancel = await json("POST", `${sessionsBase}/s-interactive/cancel`);
    expect(cancel.status).toBe(200);

    const remove = await json("DELETE", `${sessionsBase}/s-interactive`);
    expect(remove.status).toBe(200);
    expect(
      fake.tables.agent_session.some((s) => s.id === "s-interactive"),
    ).toBe(false);
  });
});
