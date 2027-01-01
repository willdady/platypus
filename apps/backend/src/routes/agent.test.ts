import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  mockSession,
  mockNoSession,
  resetMockDb,
  seedDb,
  type FakeDb,
  type Store,
} from "../test-utils.ts";
import type { FakeDbOptions } from "../fake-db.ts";
import app from "../server.ts";
import { deleteAvatar, storeAvatar } from "../services/avatar.ts";
import { RUN_HEARTBEAT_STALE_MS } from "../runs/agent-session-run-heartbeat.ts";

vi.mock("../services/avatar.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/avatar.ts")>()),
  storeAvatar: vi.fn(),
  deleteAvatar: vi.fn(),
}));

describe("Agent Routes", () => {
  beforeEach(() => {
    resetMockDb();
    vi.clearAllMocks();
  });

  const orgId = "org-1";
  const workspaceId = "ws-1";
  const baseUrl = `/organizations/${orgId}/workspaces/${workspaceId}/agents`;

  const workspaceAgent = (over: Store[string][number] = {}) => ({
    id: "agent-1",
    name: "Agent 1",
    workspaceId,
    organizationId: null,
    providerId: "p1",
    modelId: "m1",
    skillIds: [],
    subAgentIds: [],
    toolSetIds: [],
    avatarColor: 0,
    ...over,
  });

  const sharedAgent = (over: Store[string][number] = {}) =>
    workspaceAgent({
      id: "shared-1",
      name: "Shared",
      workspaceId: null,
      organizationId: orgId,
      ...over,
    });

  const otherWorkspaceAgent = () =>
    workspaceAgent({ id: "agent-2", name: "Elsewhere", workspaceId: "ws-2" });

  const attachedHere = (resourceId: string) => ({
    id: `att-${resourceId}`,
    workspaceId,
    resourceType: "agent",
    resourceId,
  });

  const defaultProvider = {
    id: "p1",
    organizationId: orgId,
    name: "Primary",
    modelIds: [{ id: "m1" }],
  };

  const world = ({
    role = "member",
    owner = "user-1",
    rows = {},
    options = {},
  }: {
    role?: "admin" | "member";
    owner?: string;
    rows?: Store;
    options?: FakeDbOptions;
  } = {}): FakeDb => {
    const provider = Object.hasOwn(rows, "provider")
      ? rows.provider
      : [defaultProvider];
    const providerAttachments = provider
      .filter((p) => p.organizationId === orgId)
      .map((p) => ({
        id: `att-provider-${String(p.id)}`,
        workspaceId,
        resourceType: "provider",
        resourceId: p.id,
      }));
    return seedDb(
      {
        organization_member: [
          { id: "m1", userId: "user-1", organizationId: orgId, role },
        ],
        workspace: [
          { id: workspaceId, organizationId: orgId, ownerId: owner },
          { id: "ws-2", organizationId: orgId, ownerId: owner },
        ],
        ...rows,
        provider,
        attachment: [
          ...(Object.hasOwn(rows, "attachment") ? rows.attachment : []),
          ...providerAttachments,
        ],
      },
      options,
    );
  };

  const agentOf = (fake: FakeDb, id: string) =>
    fake.tables.agent.find((a) => a.id === id);

  const send = (method: "POST" | "PUT", url: string, payload: unknown) =>
    app.request(url, {
      method,
      body: JSON.stringify(payload),
      headers: { "Content-Type": "application/json" },
    });

  const foreignRows = {
    workspace: [
      { id: workspaceId, organizationId: orgId, ownerId: "user-1" },
      { id: "ws-2", organizationId: orgId, ownerId: "user-1" },
      { id: "ws-x", organizationId: "org-2", ownerId: "user-x" },
    ],
    provider: [
      {
        id: "p1",
        organizationId: orgId,
        name: "Primary",
        modelIds: [{ id: "m1" }],
      },
      {
        id: "foreign-p",
        organizationId: "org-2",
        name: "Theirs",
        modelIds: [{ id: "m1" }],
      },
    ],
    skill: [{ id: "foreign-s", workspaceId: "ws-x", organizationId: null }],
    mcp: [{ id: "foreign-m", workspaceId: "ws-x", organizationId: null }],
  };

  describe("POST /", () => {
    const createBody = {
      name: "New Agent",
      description: "A test agent",
      providerId: "p1",
      modelId: "m1",
    };

    it("should return 401 if not authenticated", async () => {
      mockNoSession();
      const res = await send("POST", baseUrl, createBody);
      expect(res.status).toBe(401);
    });

    it("should return 403 if user has no workspace access", async () => {
      mockSession();
      const fake = world({ owner: "other-user" });

      const res = await send("POST", baseUrl, createBody);
      expect(res.status).toBe(403);
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a table no test seeded or wrote is absent
      expect(fake.tables.agent ?? []).toEqual([]);
    });

    it("rejects any scope in the body", async () => {
      mockSession();
      const fake = world({ rows: { agent: [] } });

      const res = await send("POST", baseUrl, {
        ...createBody,
        workspaceId: "ws-2",
        organizationId: orgId,
      });

      expect(res.status).toBe(400);
      expect(fake.tables.agent).toHaveLength(0);
    });

    it.each([
      ["another org's Provider", { providerId: "foreign-p" }],
      ["a Provider that does not exist", { providerId: "no-such-p" }],
      ["another org's Skill", { skillIds: ["foreign-s"] }],
      ["another org's MCP", { toolSetIds: ["foreign-m"] }],
      ["the old chats Tool set id", { toolSetIds: ["chats"] }],
    ])("rejects %s and writes nothing", async (_, refs) => {
      mockSession();
      const fake = world({ rows: { ...foreignRows, agent: [] } });

      const res = await send("POST", baseUrl, { ...createBody, ...refs });

      expect(res.status).toBe(400);
      expect(fake.tables.agent).toHaveLength(0);
    });

    it("creates an agent that references an attached Shared agent as a sub-agent", async () => {
      mockSession();
      const fake = world({
        rows: {
          agent: [sharedAgent()],
          attachment: [attachedHere("shared-1")],
        },
      });

      const res = await send("POST", baseUrl, {
        ...createBody,
        subAgentIds: ["shared-1"],
      });

      expect(res.status).toBe(201);
      expect(fake.tables.agent).toContainEqual(
        expect.objectContaining({
          name: "New Agent",
          subAgentIds: ["shared-1"],
        }),
      );
    });

    it("creates an agent whose Fallback model resolves on a reachable Provider", async () => {
      mockSession();
      const fake = world({
        rows: {
          provider: [
            {
              id: "p1",
              organizationId: orgId,
              name: "Primary",
              modelIds: [{ id: "m1" }],
            },
            {
              id: "p2",
              organizationId: orgId,
              name: "Fallback",
              modelIds: [{ id: "m2" }],
            },
          ],
        },
      });

      const res = await send("POST", baseUrl, {
        ...createBody,
        fallbackProviderId: "p2",
        fallbackModelId: "m2",
      });

      expect(res.status).toBe(201);
      expect(fake.tables.agent).toContainEqual(
        expect.objectContaining({
          name: "New Agent",
          fallbackProviderId: "p2",
          fallbackModelId: "m2",
        }),
      );
    });

    it("allows a Fallback model on the same Provider with a different model", async () => {
      mockSession();
      const fake = world({
        rows: {
          provider: [
            {
              id: "p1",
              organizationId: orgId,
              name: "Primary",
              modelIds: [{ id: "m1" }, { id: "m2" }],
            },
          ],
        },
      });

      const res = await send("POST", baseUrl, {
        ...createBody,
        fallbackProviderId: "p1",
        fallbackModelId: "m2",
      });

      expect(res.status).toBe(201);
      expect(fake.tables.agent).toContainEqual(
        expect.objectContaining({ fallbackModelId: "m2" }),
      );
    });

    it.each([
      [
        "the Fallback pair is incomplete",
        { fallbackProviderId: "p2" },
        /both a Provider and a model/i,
      ],
      [
        "the Fallback model is the primary model",
        { fallbackProviderId: "p1", fallbackModelId: "m1" },
        /differ from the primary/i,
      ],
      [
        "the Fallback model is not enabled on that Provider",
        { fallbackProviderId: "p2", fallbackModelId: "missing" },
        /not enabled/i,
      ],
      [
        "the Fallback Provider is not reachable here",
        { fallbackProviderId: "p3", fallbackModelId: "m3" },
        /not available/i,
      ],
    ])("rejects a Fallback model when %s", async (_label, fallback, error) => {
      mockSession();
      world({
        rows: {
          provider: [
            {
              id: "p1",
              organizationId: orgId,
              name: "Primary",
              modelIds: [{ id: "m1" }],
            },
            {
              id: "p2",
              organizationId: orgId,
              name: "Fallback",
              modelIds: [{ id: "m2" }],
            },
            {
              id: "p3",
              organizationId: "org-2",
              name: "Elsewhere",
              modelIds: [{ id: "m3" }],
            },
          ],
        },
      });

      const res = await send("POST", baseUrl, {
        ...createBody,
        ...fallback,
      });

      expect(res.status).toBe(400);
      const body = (await res.json()) as {
        error:
          string | Array<{ message?: string; path?: Array<string | number> }>;
      };
      const messages =
        typeof body.error === "string"
          ? [body.error]
          : body.error.map((issue) => issue.message ?? "");
      expect(messages.join(" ")).toMatch(error);
    });

    it("rejects a primary model that the chosen Provider does not enable", async () => {
      mockSession();
      world({
        rows: {
          provider: [
            {
              id: "p1",
              organizationId: orgId,
              name: "Primary",
              modelIds: [{ id: "m1" }],
            },
          ],
        },
      });

      const res = await send("POST", baseUrl, {
        ...createBody,
        modelId: "ghost",
      });

      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe(
        "The primary model 'ghost' is not enabled for provider 'Primary'.",
      );
    });

    it("defaults Web search off and stores it when sent", async () => {
      mockSession();
      const fake = world({ rows: { agent: [] } });

      const omitted = await send("POST", baseUrl, createBody);
      expect(omitted.status).toBe(201);
      expect(fake.tables.agent[0]).toMatchObject({ search: false });

      const enabled = await send("POST", baseUrl, {
        ...createBody,
        name: "Searcher",
        search: true,
      });
      expect(enabled.status).toBe(201);
      expect(await enabled.json()).toMatchObject({ search: true });
      expect(fake.tables.agent[1]).toMatchObject({ search: true });
    });

    it("rejects a non-boolean search on Agent create", async () => {
      mockSession();
      world({ rows: { agent: [] } });

      const res = await send("POST", baseUrl, { ...createBody, search: "yes" });
      expect(res.status).toBe(400);
    });

    it("refuses an Input placeholder on Agent create", async () => {
      mockSession();
      const fake = world({ rows: { agent: [] } });

      const res = await send("POST", baseUrl, {
        ...createBody,
        inputPlaceholder: "Ask me anything",
      });

      expect(res.status).toBe(400);
      const body = (await res.json()) as {
        error: Array<{ code: string; keys?: string[] }>;
      };
      expect(Object.keys(body)).toEqual(["error"]);
      expect(body.error).toContainEqual(
        expect.objectContaining({
          code: "unrecognized_keys",
          keys: ["inputPlaceholder"],
        }),
      );
      expect(fake.tables.agent).toEqual([]);
    });

    it("refuses an avatarColor on Agent create", async () => {
      mockSession();
      const fake = world({ rows: { agent: [] } });

      const res = await send("POST", baseUrl, {
        ...createBody,
        avatarColor: 5,
      });

      expect(res.status).toBe(400);
      const body = (await res.json()) as {
        error: Array<{ code: string; keys?: string[] }>;
      };
      expect(body.error).toContainEqual(
        expect.objectContaining({
          code: "unrecognized_keys",
          keys: ["avatarColor"],
        }),
      );
      expect(fake.tables.agent).toEqual([]);
    });

    it("accepts the primary model when it is enabled", async () => {
      mockSession();
      const fake = world({
        rows: {
          provider: [
            {
              id: "p1",
              organizationId: orgId,
              name: "Primary",
              modelIds: [{ id: "m1" }],
            },
          ],
        },
      });

      const res = await send("POST", baseUrl, createBody);
      expect(res.status).toBe(201);
      expect(fake.tables.agent).toHaveLength(1);
    });

    it("accepts a description at the 1024-character limit", async () => {
      mockSession();
      world();

      const res = await send("POST", baseUrl, {
        ...createBody,
        description: "a".repeat(1024),
      });

      expect(res.status).toBe(201);
    });

    it("should return 400 if description is too long", async () => {
      mockSession();
      world();

      const res = await send("POST", baseUrl, {
        ...createBody,
        description: "a".repeat(1025),
      });

      expect(res.status).toBe(400);
      const body = (await res.json()) as {
        error: { code: string; path: string[] }[];
      };
      expect(Object.keys(body)).toEqual(["error"]);
      expect(Array.isArray(body.error)).toBe(true);
      expect(body.error[0].code).toBe("too_big");
      expect(body.error[0].path).toContain("description");
    });

    it.each([
      [1, 201],
      [1.5, 400],
    ])("creating with topP %s returns %s", async (topP, status) => {
      mockSession();
      world();

      const res = await send("POST", baseUrl, { ...createBody, topP });

      expect(res.status).toBe(status);
    });
  });

  describe("GET /", () => {
    it("should list workspace and attached org agents tagged with scope", async () => {
      mockSession();
      world({
        rows: {
          agent: [
            workspaceAgent(),
            sharedAgent(),
            sharedAgent({ id: "shared-2", name: "Unattached" }),
            otherWorkspaceAgent(),
          ],
          attachment: [attachedHere("shared-1")],
          workspace_agent_pin: [{ workspaceId, agentId: "shared-1" }],
          workspace_agent_hidden: [{ workspaceId, agentId: "agent-1" }],
        },
      });

      const res = await app.request(baseUrl);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        results: [
          expect.objectContaining({
            id: "agent-1",
            scope: "workspace",
            isPinned: false,
            isHidden: true,
            lastActiveAt: null,
            isRunning: false,
          }),
          expect.objectContaining({
            id: "shared-1",
            scope: "organization",
            isPinned: true,
            isHidden: false,
            lastActiveAt: null,
            isRunning: false,
          }),
        ],
      });
    });

    it("lists the newest interactive Session's lastActiveAt and leaves out A2A and Trigger-run Sessions", async () => {
      mockSession();
      world({
        rows: {
          agent: [
            workspaceAgent(),
            workspaceAgent({ id: "agent-2", name: "Agent 2" }),
            workspaceAgent({ id: "agent-3", name: "Agent 3" }),
          ],
          agent_session: [
            {
              id: "interactive-old",
              workspaceId,
              agentId: "agent-1",
              createdAt: new Date("2026-01-01T00:00:00.000Z"),
              lastTurnAt: new Date("2026-01-02T00:00:00.000Z"),
            },
            {
              id: "interactive-new",
              workspaceId,
              agentId: "agent-1",
              createdAt: new Date("2026-03-01T00:00:00.000Z"),
              lastTurnAt: null,
            },
            {
              id: "interactive-latest-turn",
              workspaceId,
              agentId: "agent-1",
              createdAt: new Date("2026-01-01T00:00:00.000Z"),
              lastTurnAt: new Date("2026-05-01T00:00:00.000Z"),
            },
            {
              id: "a2a-newer",
              workspaceId,
              agentId: "agent-1",
              a2aEndpointId: "endpoint-1",
              createdAt: new Date("2026-06-01T00:00:00.000Z"),
            },
            {
              id: "trigger-newer",
              workspaceId,
              agentId: "agent-1",
              triggerRunId: "run-1",
              createdAt: new Date("2026-07-01T00:00:00.000Z"),
            },
            {
              id: "a2a-only",
              workspaceId,
              agentId: "agent-2",
              a2aEndpointId: "endpoint-1",
              createdAt: new Date("2026-06-01T00:00:00.000Z"),
            },
            {
              id: "trigger-only",
              workspaceId,
              agentId: "agent-2",
              triggerRunId: "run-2",
              createdAt: new Date("2026-07-01T00:00:00.000Z"),
            },
          ],
        },
      });

      const res = await app.request(baseUrl);
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        results: {
          id: string;
          lastActiveAt: string | null;
          isRunning: boolean;
        }[];
      };
      const byId = Object.fromEntries(body.results.map((row) => [row.id, row]));
      expect(byId["agent-1"].lastActiveAt).toBe("2026-05-01T00:00:00.000Z");
      expect(byId["agent-2"].lastActiveAt).toBeNull();
      expect(byId["agent-3"].lastActiveAt).toBeNull();
      expect(byId["agent-3"].isRunning).toBe(false);
    });

    it("marks an Agent running in any kind of Session, ignoring stale heartbeats", async () => {
      mockSession();
      const fresh = new Date();
      const stale = new Date(Date.now() - RUN_HEARTBEAT_STALE_MS - 1_000);
      const ids = [
        "running-interactive",
        "running-a2a",
        "running-trigger",
        "running-stale",
        "idle-fresh",
      ];
      world({
        rows: {
          agent: ids.map((id) => workspaceAgent({ id, name: id })),
          agent_session: [
            {
              id: "s1",
              workspaceId,
              agentId: "running-interactive",
              status: "running",
              runHeartbeatAt: fresh,
            },
            {
              id: "s2",
              workspaceId,
              agentId: "running-a2a",
              status: "running",
              runHeartbeatAt: fresh,
              a2aEndpointId: "endpoint-1",
            },
            {
              id: "s3",
              workspaceId,
              agentId: "running-trigger",
              status: "running",
              runHeartbeatAt: fresh,
              triggerRunId: "run-1",
            },
            {
              id: "s4",
              workspaceId,
              agentId: "running-stale",
              status: "running",
              runHeartbeatAt: stale,
            },
            {
              id: "s5",
              workspaceId,
              agentId: "idle-fresh",
              status: "succeeded",
              runHeartbeatAt: fresh,
            },
          ],
        },
      });

      const res = await app.request(baseUrl);
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        results: { id: string; isRunning: boolean }[];
      };
      expect(
        Object.fromEntries(body.results.map((row) => [row.id, row.isRunning])),
      ).toEqual({
        "running-interactive": true,
        "running-a2a": true,
        "running-trigger": true,
        "running-stale": false,
        "idle-fresh": false,
      });
    });

    it("lists a Shared Agent's activity from this Workspace only", async () => {
      mockSession();
      world({
        rows: {
          agent: [sharedAgent()],
          attachment: [attachedHere("shared-1")],
          agent_session: [
            {
              id: "here",
              workspaceId,
              agentId: "shared-1",
              createdAt: new Date("2026-01-01T00:00:00.000Z"),
              lastTurnAt: new Date("2026-02-01T00:00:00.000Z"),
            },
            {
              id: "elsewhere",
              workspaceId: "ws-2",
              agentId: "shared-1",
              status: "running",
              runHeartbeatAt: new Date(),
              createdAt: new Date("2026-04-01T00:00:00.000Z"),
              lastTurnAt: new Date("2026-05-01T00:00:00.000Z"),
            },
          ],
        },
      });

      const res = await app.request(baseUrl);
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        results: {
          id: string;
          lastActiveAt: string | null;
          isRunning: boolean;
        }[];
      };
      expect(body.results).toEqual([
        expect.objectContaining({
          id: "shared-1",
          lastActiveAt: "2026-02-01T00:00:00.000Z",
          isRunning: false,
        }),
      ]);
    });
  });

  describe("GET /:agentId", () => {
    const rows = {
      agent: [
        workspaceAgent(),
        sharedAgent(),
        sharedAgent({ id: "shared-2", name: "Unattached" }),
        otherWorkspaceAgent(),
      ],
      attachment: [attachedHere("shared-1")],
    };

    it("should return a workspace agent tagged scope workspace", async () => {
      mockSession();
      world({ rows });

      const res = await app.request(`${baseUrl}/agent-1`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(
        expect.objectContaining({
          id: "agent-1",
          name: "Agent 1",
          workspaceId,
          scope: "workspace",
        }),
      );
    });

    it("should return an attached org agent tagged scope organization", async () => {
      mockSession();
      world({ rows });

      const res = await app.request(`${baseUrl}/shared-1`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(
        expect.objectContaining({
          id: "shared-1",
          name: "Shared",
          organizationId: orgId,
          scope: "organization",
        }),
      );
    });

    it.each([
      ["a missing agent", "nope"],
      ["an org agent that is not attached here", "shared-2"],
      ["another workspace's agent", "agent-2"],
    ])("should 404 %s", async (_label, id) => {
      mockSession();
      world({ rows });

      const res = await app.request(`${baseUrl}/${id}`);
      expect(res.status).toBe(404);
    });
  });

  describe("PUT /:agentId", () => {
    const updateBody = {
      name: "Updated Agent",
      description: "An updated agent",
      providerId: "p1",
      modelId: "m1",
    };

    const put = (id: string, payload: unknown = updateBody) =>
      send("PUT", `${baseUrl}/${id}`, payload);

    it("refuses an Input placeholder on Agent update", async () => {
      mockSession();
      const fake = world({ rows: { agent: [workspaceAgent()] } });

      const res = await put("agent-1", {
        ...updateBody,
        inputPlaceholder: "Ask me anything",
      });

      expect(res.status).toBe(400);
      const body = (await res.json()) as {
        error: Array<{ code: string; keys?: string[] }>;
      };
      expect(Object.keys(body)).toEqual(["error"]);
      expect(body.error).toContainEqual(
        expect.objectContaining({
          code: "unrecognized_keys",
          keys: ["inputPlaceholder"],
        }),
      );
      expect(agentOf(fake, "agent-1")).toMatchObject({ name: "Agent 1" });
    });

    it("refuses an avatarColor on Agent update", async () => {
      mockSession();
      const fake = world({ rows: { agent: [workspaceAgent()] } });

      const res = await put("agent-1", { ...updateBody, avatarColor: 5 });

      expect(res.status).toBe(400);
      const body = (await res.json()) as {
        error: Array<{ code: string; keys?: string[] }>;
      };
      expect(body.error).toContainEqual(
        expect.objectContaining({
          code: "unrecognized_keys",
          keys: ["avatarColor"],
        }),
      );
      expect(agentOf(fake, "agent-1")).toMatchObject({
        name: "Agent 1",
        avatarColor: 0,
      });
    });

    const rows = (agents: Store[string] = []) => ({
      agent: [
        workspaceAgent(),
        sharedAgent(),
        otherWorkspaceAgent(),
        ...agents,
      ],
      attachment: [attachedHere("shared-1")],
    });

    it.each([
      ["another org's Provider", { providerId: "foreign-p" }],
      ["another org's Skill", { skillIds: ["foreign-s"] }],
      ["another org's MCP", { toolSetIds: ["foreign-m"] }],
      ["the old chats Tool set id", { toolSetIds: ["chats"] }],
    ])(
      "rejects switching to %s and leaves the agent unchanged",
      async (_, refs) => {
        mockSession();
        const fake = world({ rows: { ...rows(), ...foreignRows } });

        const res = await put("agent-1", { ...updateBody, ...refs });

        expect(res.status).toBe(400);
        expect(agentOf(fake, "agent-1")).toMatchObject({
          name: "Agent 1",
          providerId: "p1",
        });
      },
    );

    it("still saves an agent whose existing Provider is no longer reachable", async () => {
      mockSession();
      const fake = world({
        rows: rows([workspaceAgent({ id: "agent-3", providerId: "detached" })]),
      });

      const res = await put("agent-3", {
        ...updateBody,
        providerId: "detached",
      });

      expect(res.status).toBe(200);
      expect(agentOf(fake, "agent-3")).toMatchObject({ name: "Updated Agent" });
    });

    it("rejects changing the model to one the Provider does not enable and leaves the agent unchanged", async () => {
      mockSession();
      const fake = world({ rows: rows() });

      const res = await put("agent-1", {
        ...updateBody,
        modelId: "ghost",
      });

      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe(
        "The primary model 'ghost' is not enabled for provider 'Primary'.",
      );
      expect(agentOf(fake, "agent-1")).toMatchObject({ modelId: "m1" });
    });

    it("should update a workspace agent if user is editor", async () => {
      mockSession();
      const fake = world({ rows: rows() });

      const res = await put("agent-1");

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(
        expect.objectContaining({ id: "agent-1", name: "Updated Agent" }),
      );
      expect(agentOf(fake, "agent-1")).toMatchObject({ name: "Updated Agent" });
      expect(agentOf(fake, "agent-2")).toMatchObject({ name: "Elsewhere" });
    });

    it.each([
      [1, 200],
      [1.5, 400],
    ])("updating with topP %s returns %s", async (topP, status) => {
      mockSession();
      world({ rows: rows() });

      const res = await put("agent-1", { ...updateBody, topP });

      expect(res.status).toBe(status);
    });

    it.each([
      [1024, 200],
      [1025, 400],
    ])(
      "updating with a %s-character description returns %s",
      async (length, status) => {
        mockSession();
        world({ rows: rows() });

        const res = await put("agent-1", {
          ...updateBody,
          description: "a".repeat(length),
        });

        expect(res.status).toBe(status);
      },
    );

    it("updates Web search and leaves it alone when the update omits it", async () => {
      mockSession();
      const fake = world({
        rows: rows([workspaceAgent({ id: "agent-1", search: false })]),
      });

      const enabled = await put("agent-1", { ...updateBody, search: true });
      expect(enabled.status).toBe(200);
      expect(await enabled.json()).toMatchObject({ search: true });
      expect(agentOf(fake, "agent-1")).toMatchObject({ search: true });

      const omitted = await put("agent-1", updateBody);
      expect(omitted.status).toBe(200);
      expect(agentOf(fake, "agent-1")).toMatchObject({ search: true });

      const disabled = await put("agent-1", { ...updateBody, search: false });
      expect(disabled.status).toBe(200);
      expect(agentOf(fake, "agent-1")).toMatchObject({ search: false });
    });

    it("persists a cleared temperature as null instead of keeping the old value (#263)", async () => {
      mockSession();
      const fake = world({
        rows: { agent: [workspaceAgent({ temperature: 0.7 })] },
      });

      const res = await put("agent-1", { ...updateBody, temperature: null });

      expect(res.status).toBe(200);
      expect(agentOf(fake, "agent-1")?.temperature).toBeNull();
    });

    it("accepts an attached Shared agent as a sub-agent, so a Promoted sub-Agent keeps its parent savable", async () => {
      mockSession();
      const fake = world({ rows: rows() });

      const res = await put("agent-1", {
        ...updateBody,
        subAgentIds: ["shared-1"],
      });

      expect(res.status).toBe(200);
      expect(agentOf(fake, "agent-1")?.subAgentIds).toEqual(["shared-1"]);
    });

    it.each([
      ["another workspace's agent", "agent-2"],
      ["an unattached Shared agent", "shared-2"],
    ])(
      "rejects a sub-agent that is not visible in this workspace: %s",
      async (_label, subId) => {
        mockSession();
        const fake = world({
          rows: rows([sharedAgent({ id: "shared-2", name: "Unattached" })]),
        });

        const res = await put("agent-1", {
          ...updateBody,
          subAgentIds: [subId],
        });

        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({
          error: "One or more sub-agents are not available in this workspace",
        });
        expect(agentOf(fake, "agent-1")).toMatchObject({
          name: "Agent 1",
          subAgentIds: [],
        });
      },
    );

    it.each(["member", "admin"] as const)(
      "should lock an attached shared agent for a %s",
      async (role) => {
        mockSession();
        const fake = world({ role, rows: rows() });

        const res = await put("shared-1");

        expect(res.status).toBe(403);
        expect(agentOf(fake, "shared-1")).toMatchObject({ name: "Shared" });
      },
    );

    it("should 404 another workspace's agent and leave it unchanged", async () => {
      mockSession();
      const fake = world({ rows: rows() });

      const res = await put("agent-2");

      expect(res.status).toBe(404);
      expect(agentOf(fake, "agent-2")).toMatchObject({ name: "Elsewhere" });
    });
  });

  describe("avatar routes", () => {
    const avatarWorld = (): FakeDb =>
      world({
        rows: {
          agent: [
            workspaceAgent({ avatarKey: "old" }),
            workspaceAgent({
              id: "agent-2",
              workspaceId: "ws-2",
              avatarKey: "theirs",
            }),
            sharedAgent(),
          ],
          attachment: [attachedHere("shared-1")],
        },
      });

    const upload = (agentId: string) => {
      const form = new FormData();
      form.append("file", new File(["x"], "a.png", { type: "image/png" }));
      return app.request(`${baseUrl}/${agentId}/avatar`, {
        method: "POST",
        body: form,
      });
    };

    const keyOf = (fake: FakeDb, id: string) => agentOf(fake, id)?.avatarKey;

    it("stores the upload and persists its key on the agent", async () => {
      mockSession();
      const fake = avatarWorld();
      vi.mocked(storeAvatar).mockResolvedValue({ ok: true, key: "new" });

      const res = await upload("agent-1");

      expect(res.status).toBe(200);
      expect(storeAvatar).toHaveBeenCalledWith(expect.any(File), "agent-1");
      expect(keyOf(fake, "agent-1")).toBe("new");
      expect(keyOf(fake, "agent-2")).toBe("theirs");
      expect(keyOf(fake, "shared-1")).toBeUndefined();
    });

    it("returns 400 with the rejection when the upload is invalid", async () => {
      mockSession();
      const fake = avatarWorld();
      vi.mocked(storeAvatar).mockResolvedValue({
        ok: false,
        error: "Invalid file type",
      });

      const res = await upload("agent-1");

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Invalid file type" });
      expect(keyOf(fake, "agent-1")).toBe("old");
    });

    it("404s when the agent is deleted mid-request", async () => {
      mockSession();
      const fake = world();
      vi.mocked(storeAvatar).mockImplementationOnce(() => {
        fake.tables.agent = fake.tables.agent.filter((a) => a.id !== "agent-1");
        return Promise.resolve({ ok: true, key: "new" });
      });

      const res = await upload("agent-1");

      expect(res.status).toBe(404);
    });

    it("rejects a body over the limit before reading it", async () => {
      mockSession();
      world();
      const form = new FormData();
      form.append(
        "file",
        new File([new Uint8Array(6 * 1024 * 1024)], "a.png", {
          type: "image/png",
        }),
      );

      const res = await app.request(`${baseUrl}/agent-1/avatar`, {
        method: "POST",
        body: form,
      });

      expect(res.status).toBe(400);
      expect(storeAvatar).not.toHaveBeenCalled();
    });

    it.each([
      ["locks an attached Shared agent", "shared-1", 403],
      ["404s another workspace's agent", "agent-2", 404],
    ])("POST %s", async (_label, id, status) => {
      mockSession();
      avatarWorld();

      const res = await upload(id);

      expect(res.status).toBe(status);
      expect(storeAvatar).not.toHaveBeenCalled();
    });

    it("DELETE removes the stored avatar and clears the key", async () => {
      mockSession();
      const fake = avatarWorld();

      const res = await app.request(`${baseUrl}/agent-1/avatar`, {
        method: "DELETE",
      });

      expect(res.status).toBe(200);
      expect(deleteAvatar).toHaveBeenCalledWith("old");
      expect(keyOf(fake, "agent-1")).toBeNull();
      expect(keyOf(fake, "agent-2")).toBe("theirs");
    });

    it.each([
      ["locks an attached Shared agent", "shared-1", 403],
      ["404s another workspace's agent", "agent-2", 404],
    ])("DELETE %s", async (_label, id, status) => {
      mockSession();
      avatarWorld();

      const res = await app.request(`${baseUrl}/${id}/avatar`, {
        method: "DELETE",
      });

      expect(res.status).toBe(status);
      expect(deleteAvatar).not.toHaveBeenCalled();
    });
  });

  describe("pin routes", () => {
    const pinWorld = ({
      owner = "user-1",
      role = "member",
      pins = [],
      hidden = [],
    }: {
      owner?: string;
      role?: "admin" | "member";
      pins?: { workspaceId: string; agentId: string }[];
      hidden?: { workspaceId: string; agentId: string }[];
    } = {}): FakeDb =>
      world({
        owner,
        role,
        rows: {
          agent: [
            workspaceAgent({ name: "Mine" }),
            otherWorkspaceAgent(),
            sharedAgent(),
            sharedAgent({ id: "shared-2", name: "Unattached" }),
          ],
          attachment: [
            attachedHere("shared-1"),
            { ...attachedHere("shared-1"), id: "att-2", workspaceId: "ws-2" },
          ],
          workspace_agent_pin: pins,
          workspace_agent_hidden: hidden,
        },
        options: {
          unique: {
            workspace_agent_pin: [
              {
                name: "workspace_agent_pin_workspace_id_agent_id_pk",
                columns: ["workspace_id", "agent_id"],
              },
            ],
            workspace_agent_hidden: [
              {
                name: "workspace_agent_hidden_workspace_id_agent_id_pk",
                columns: ["workspace_id", "agent_id"],
              },
            ],
          },
        },
      });

    const pin = (agentId: string, method: "PUT" | "DELETE", ws = workspaceId) =>
      app.request(
        `/organizations/${orgId}/workspaces/${ws}/agents/${agentId}/pin`,
        { method },
      );

    const pinned = (fake: FakeDb) =>
      fake.tables.workspace_agent_pin.map((p) => [p.workspaceId, p.agentId]);

    const listed = async (ws = workspaceId) => {
      const res = await app.request(
        `/organizations/${orgId}/workspaces/${ws}/agents`,
      );
      const { results } = (await res.json()) as {
        results: { id: string; isPinned: boolean }[];
      };
      return Object.fromEntries(results.map((a) => [a.id, a.isPinned]));
    };

    it.each([
      ["a Workspace Agent", "agent-1"],
      ["an attached Shared Agent", "shared-1"],
    ])("the Owner pins and unpins %s", async (_label, id) => {
      mockSession();
      const fake = pinWorld();

      expect((await pin(id, "PUT")).status).toBe(200);
      expect(pinned(fake)).toEqual([[workspaceId, id]]);
      expect((await listed())[id]).toBe(true);

      expect((await pin(id, "DELETE")).status).toBe(200);
      expect(pinned(fake)).toEqual([]);
      expect((await listed())[id]).toBe(false);
    });

    it("lists every visible Agent unpinned when nothing is pinned", async () => {
      mockSession();
      pinWorld();

      expect(await listed()).toEqual({ "agent-1": false, "shared-1": false });
    });

    it("pins and unpins idempotently", async () => {
      mockSession();
      const fake = pinWorld();

      expect((await pin("agent-1", "PUT")).status).toBe(200);
      expect((await pin("agent-1", "PUT")).status).toBe(200);
      expect(pinned(fake)).toEqual([[workspaceId, "agent-1"]]);

      expect((await pin("agent-1", "DELETE")).status).toBe(200);
      expect((await pin("agent-1", "DELETE")).status).toBe(200);
      expect(pinned(fake)).toEqual([]);
    });

    it("pins with one insert, without reading the pin table first", async () => {
      mockSession();
      const fake = pinWorld();

      expect((await pin("agent-1", "PUT")).status).toBe(200);

      expect(
        fake.queries.filter((q) => q.table === "workspace_agent_pin"),
      ).toEqual([{ kind: "insert", table: "workspace_agent_pin" }]);
    });

    it("pins a Shared Agent in this Workspace only", async () => {
      mockSession();
      pinWorld();

      await pin("shared-1", "PUT");

      expect((await listed())["shared-1"]).toBe(true);
      expect((await listed("ws-2"))["shared-1"]).toBe(false);
    });

    it.each([
      ["another Workspace's Agent", "agent-2"],
      ["an unattached Shared Agent", "shared-2"],
      ["a missing Agent", "nope"],
    ])("404s pinning %s", async (_label, id) => {
      mockSession();
      const fake = pinWorld();

      expect((await pin(id, "PUT")).status).toBe(404);
      expect(pinned(fake)).toEqual([]);
    });

    it.each(["PUT", "DELETE"] as const)(
      "refuses %s from a non-Owner",
      async (method) => {
        mockSession();
        const fake = pinWorld({
          owner: "someone-else",
          role: "admin",
          pins: [{ workspaceId, agentId: "agent-1" }],
        });

        expect((await pin("agent-1", method)).status).toBe(403);
        expect(pinned(fake)).toEqual([[workspaceId, "agent-1"]]);
      },
    );
  });

  describe("hidden routes", () => {
    const hide = (
      agentId: string,
      method: "PUT" | "DELETE",
      ws = workspaceId,
    ) =>
      app.request(
        `/organizations/${orgId}/workspaces/${ws}/agents/${agentId}/hidden`,
        { method },
      );
    const pin = (agentId: string, method: "PUT" | "DELETE", ws = workspaceId) =>
      app.request(
        `/organizations/${orgId}/workspaces/${ws}/agents/${agentId}/pin`,
        { method },
      );
    const hidden = (fake: FakeDb) =>
      fake.tables.workspace_agent_hidden.map((p) => [p.workspaceId, p.agentId]);
    const pinned = (fake: FakeDb) =>
      fake.tables.workspace_agent_pin.map((p) => [p.workspaceId, p.agentId]);
    const listedHidden = async (ws = workspaceId) => {
      const res = await app.request(
        `/organizations/${orgId}/workspaces/${ws}/agents`,
      );
      const { results } = (await res.json()) as {
        results: { id: string; isHidden: boolean }[];
      };
      return Object.fromEntries(results.map((a) => [a.id, a.isHidden]));
    };

    const hiddenWorld = ({
      owner = "user-1",
      role = "member",
      pins = [],
      hiddenRows = [],
    }: {
      owner?: string;
      role?: "admin" | "member";
      pins?: { workspaceId: string; agentId: string }[];
      hiddenRows?: { workspaceId: string; agentId: string }[];
    } = {}): FakeDb =>
      world({
        owner,
        role,
        rows: {
          agent: [
            workspaceAgent({ name: "Mine" }),
            otherWorkspaceAgent(),
            sharedAgent(),
            sharedAgent({ id: "shared-2", name: "Unattached" }),
          ],
          attachment: [
            attachedHere("shared-1"),
            { ...attachedHere("shared-1"), id: "att-2", workspaceId: "ws-2" },
          ],
          workspace_agent_pin: pins,
          workspace_agent_hidden: hiddenRows,
        },
        options: {
          unique: {
            workspace_agent_pin: [
              {
                name: "workspace_agent_pin_workspace_id_agent_id_pk",
                columns: ["workspace_id", "agent_id"],
              },
            ],
            workspace_agent_hidden: [
              {
                name: "workspace_agent_hidden_workspace_id_agent_id_pk",
                columns: ["workspace_id", "agent_id"],
              },
            ],
          },
        },
      });

    it.each([
      ["a Workspace Agent", "agent-1"],
      ["an attached Shared Agent", "shared-1"],
    ])("the Owner hides and unhides %s", async (_label, id) => {
      mockSession();
      const fake = hiddenWorld();

      const hideRes = await hide(id, "PUT");
      expect(hideRes.status).toBe(200);
      expect(await hideRes.json()).toEqual({ message: "Agent hidden" });
      expect(hidden(fake)).toEqual([[workspaceId, id]]);
      expect((await listedHidden())[id]).toBe(true);

      const unhideRes = await hide(id, "DELETE");
      expect(unhideRes.status).toBe(200);
      expect(await unhideRes.json()).toEqual({ message: "Agent unhidden" });
      expect(hidden(fake)).toEqual([]);
      expect((await listedHidden())[id]).toBe(false);
    });

    it("hides and unhides idempotently", async () => {
      mockSession();
      const fake = hiddenWorld();

      expect((await hide("agent-1", "PUT")).status).toBe(200);
      expect((await hide("agent-1", "PUT")).status).toBe(200);
      expect(hidden(fake)).toEqual([[workspaceId, "agent-1"]]);

      expect((await hide("agent-1", "DELETE")).status).toBe(200);
      expect((await hide("agent-1", "DELETE")).status).toBe(200);
      expect(hidden(fake)).toEqual([]);
    });

    it("hiding a pinned Agent removes the pin in the same transaction", async () => {
      mockSession();
      const fake = hiddenWorld({
        pins: [{ workspaceId, agentId: "agent-1" }],
      });

      expect((await hide("agent-1", "PUT")).status).toBe(200);

      expect(hidden(fake)).toEqual([[workspaceId, "agent-1"]]);
      expect(pinned(fake)).toEqual([]);
    });

    it("pinning a hidden Agent removes the hidden mark in the same transaction", async () => {
      mockSession();
      const fake = hiddenWorld({
        hiddenRows: [{ workspaceId, agentId: "agent-1" }],
      });

      expect((await pin("agent-1", "PUT")).status).toBe(200);

      expect(pinned(fake)).toEqual([[workspaceId, "agent-1"]]);
      expect(hidden(fake)).toEqual([]);
    });

    it("unpinning does not hide and unhiding does not pin", async () => {
      mockSession();
      const fake = hiddenWorld({
        pins: [{ workspaceId, agentId: "agent-1" }],
      });

      expect((await pin("agent-1", "DELETE")).status).toBe(200);
      expect(hidden(fake)).toEqual([]);

      expect((await hide("agent-1", "PUT")).status).toBe(200);
      expect((await hide("agent-1", "DELETE")).status).toBe(200);
      expect(pinned(fake)).toEqual([]);
    });

    it("hides a Shared Agent in this Workspace only", async () => {
      mockSession();
      hiddenWorld();

      await hide("shared-1", "PUT");

      expect((await listedHidden())["shared-1"]).toBe(true);
      expect((await listedHidden("ws-2"))["shared-1"]).toBe(false);
    });

    it.each([
      ["another Workspace's Agent", "agent-2"],
      ["an unattached Shared Agent", "shared-2"],
      ["a missing Agent", "nope"],
    ])("404s hiding %s", async (_label, id) => {
      mockSession();
      const fake = hiddenWorld();

      expect((await hide(id, "PUT")).status).toBe(404);
      expect(hidden(fake)).toEqual([]);
    });

    it.each(["PUT", "DELETE"] as const)(
      "refuses %s from an Org Admin who is not the Workspace Owner",
      async (method) => {
        mockSession();
        const fake = hiddenWorld({
          owner: "someone-else",
          role: "admin",
          hiddenRows: [{ workspaceId, agentId: "agent-1" }],
        });

        expect((await hide("agent-1", method)).status).toBe(403);
        expect(hidden(fake)).toEqual([[workspaceId, "agent-1"]]);
      },
    );
  });

  describe("POST /:agentId/promote", () => {
    const promote = (id = "agent-1") =>
      app.request(`${baseUrl}/${id}/promote`, { method: "POST" });

    const references = {
      provider: [
        {
          id: "p1",
          name: "Shared Provider",
          organizationId: orgId,
          workspaceId: null,
          modelIds: [{ id: "m1", passthroughFileTypes: [] }],
        },
      ],
      skill: [
        { id: "s1", name: "ws-skill", organizationId: null, workspaceId },
      ],
    };

    it("returns 403 if not org admin", async () => {
      mockSession();
      const fake = world({ rows: { agent: [workspaceAgent()] } });

      const res = await promote();
      expect(res.status).toBe(403);
      expect(agentOf(fake, "agent-1")).toMatchObject({ workspaceId });
    });

    it.each([
      ["does not exist", "nope"],
      ["belongs to another workspace", "agent-2"],
    ])("returns 404 if the agent %s", async (_label, id) => {
      mockSession();
      const fake = world({
        role: "admin",
        rows: { ...references, agent: [otherWorkspaceAgent()] },
      });

      const res = await promote(id);
      expect(res.status).toBe(404);
      expect(agentOf(fake, "agent-2")).toMatchObject({
        workspaceId: "ws-2",
        organizationId: null,
      });
    });

    it("blocks promotion and lists workspace-private references (no-cascade)", async () => {
      mockSession();
      const fake = world({
        role: "admin",
        rows: { ...references, agent: [workspaceAgent({ skillIds: ["s1"] })] },
      });

      const res = await promote();
      expect(res.status).toBe(422);
      const body = (await res.json()) as { blockers: unknown[] };
      expect(body.blockers).toEqual([
        { type: "skill", id: "s1", name: "ws-skill" },
      ]);
      expect(agentOf(fake, "agent-1")).toMatchObject({
        workspaceId,
        organizationId: null,
      });
      expect(fake.tables.attachment).toEqual([
        expect.objectContaining({
          resourceType: "provider",
          resourceId: "p1",
        }),
      ]);
    });

    it("re-scopes the agent to org and auto-attaches the origin workspace", async () => {
      mockSession();
      const fake = world({
        role: "admin",
        rows: { ...references, agent: [workspaceAgent()] },
      });

      const res = await promote();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(
        expect.objectContaining({
          id: "agent-1",
          organizationId: orgId,
          workspaceId: null,
          scope: "organization",
        }),
      );
      expect(agentOf(fake, "agent-1")).toMatchObject({
        organizationId: orgId,
        workspaceId: null,
      });
      expect(fake.tables.attachment).toContainEqual(
        expect.objectContaining({
          workspaceId,
          resourceType: "agent",
          resourceId: "agent-1",
        }),
      );
    });

    it("refuses promotion when the primary model is not enabled on the shared provider", async () => {
      mockSession();
      const fake = world({
        role: "admin",
        rows: {
          ...references,
          agent: [workspaceAgent({ modelId: "ghost" })],
        },
      });

      const res = await promote();

      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe(
        "The primary model 'ghost' is not enabled for provider 'Shared Provider'.",
      );
      expect(agentOf(fake, "agent-1")).toMatchObject({
        workspaceId,
        organizationId: null,
      });
    });
  });
});
