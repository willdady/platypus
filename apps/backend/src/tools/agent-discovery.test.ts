import { describe, it, expect, beforeEach } from "vitest";
import { callTool, resetMockDb, seedDb } from "../test-utils.ts";

import { createAgentDiscoveryTools } from "./agent-discovery.ts";
import { registerToolSet } from "./index.ts";

const workspaceId = "ws-1";
const orgId = "org-1";
const frontendUrl = "http://localhost:3000";

type Scope = { workspaceId?: string; organizationId?: string };
const mine: Scope = { workspaceId };
const org: Scope = { organizationId: orgId };

const row = (id: string, scope: Scope, over: Record<string, unknown> = {}) => ({
  id,
  name: id,
  workspaceId: scope.workspaceId ?? null,
  organizationId: scope.organizationId ?? null,
  ...over,
});

const attached = (
  resourceType: string,
  resourceId: string,
  ws = workspaceId,
) => ({
  id: `att-${resourceId}-${ws}`,
  workspaceId: ws,
  resourceType,
  resourceId,
});

const seedScoped = (
  type: "agent" | "mcp" | "provider",
  fields: (id: string) => Record<string, unknown> = () => ({}),
) => {
  const seeded = (id: string, scope: Scope) => row(id, scope, fields(id));
  return {
    [type]: [
      seeded(`${type}-mine`, mine),
      seeded(`${type}-shared`, org),
      seeded(`${type}-elsewhere`, { workspaceId: "ws-2" }),
      seeded(`${type}-unattached`, org),
      seeded(`${type}-other-org`, { organizationId: "org-2" }),
    ],
    attachment: [
      attached(type, `${type}-shared`),
      attached(type, `${type}-unattached`, "ws-2"),
      attached(type, `${type}-other-org`),
    ],
  };
};

describe("createAgentDiscoveryTools", () => {
  let tools: ReturnType<typeof createAgentDiscoveryTools>;

  beforeEach(() => {
    resetMockDb();
    tools = createAgentDiscoveryTools(workspaceId, orgId, frontendUrl);
  });

  it("returns the expected tool names", () => {
    expect(Object.keys(tools)).toEqual([
      "listToolSets",
      "listModelProviders",
      "listAgents",
      "getAgent",
    ]);
  });

  describe("listModelProviders", () => {
    it("lists only this organization's providers attached to this workspace", async () => {
      seedDb({
        provider: [
          row("provider-attached", org, {
            modelIds: [{ id: "model-a", passthroughFileTypes: [] }],
          }),
          row("provider-unattached", org, {
            modelIds: [{ id: "model-a", passthroughFileTypes: [] }],
          }),
          row(
            "provider-other-org",
            { organizationId: "org-2" },
            {
              modelIds: [{ id: "model-a", passthroughFileTypes: [] }],
            },
          ),
          row("provider-workspace", mine, {
            modelIds: [{ id: "model-a", passthroughFileTypes: [] }],
          }),
        ],
        attachment: [
          attached("provider", "provider-attached"),
          attached("provider", "provider-unattached", "ws-2"),
          attached("provider", "provider-other-org"),
          attached("provider", "provider-workspace"),
        ],
      });

      expect(await callTool(tools.listModelProviders, {})).toEqual([
        {
          id: "provider-attached",
          name: "provider-attached",
          modelIds: ["model-a"],
        },
      ]);
    });

    it("advertises per-model objects by id, and an aliased model by its alias reference", async () => {
      seedDb({
        provider: [
          row("p1", org, {
            modelIds: [
              {
                id: "gpt-4",
                passthroughFileTypes: ["image/*"],
                alias: "flagship",
              },
              { id: "gpt-4o-mini", passthroughFileTypes: [] },
            ],
          }),
        ],
        attachment: [attached("provider", "p1")],
      });

      expect(await callTool(tools.listModelProviders, {})).toEqual([
        { id: "p1", name: "p1", modelIds: ["alias:flagship", "gpt-4o-mini"] },
      ]);
    });
  });

  it("listToolSets lists the registered tool sets and this workspace's visible MCPs", async () => {
    registerToolSet("test-set", {
      name: "Test set",
      category: "Testing",
      description: "A registered set",
      buildTurnTools: () => Promise.resolve({}),
    });
    seedDb(seedScoped("mcp"));

    const result = (await callTool(tools.listToolSets, {})) as {
      category: string;
    }[];

    expect(result).toContainEqual({
      id: "test-set",
      name: "Test set",
      category: "Testing",
      description: "A registered set",
    });
    expect(result.filter((entry) => entry.category === "MCP")).toEqual([
      { id: "mcp-mine", name: "mcp-mine", category: "MCP" },
      { id: "mcp-shared", name: "mcp-shared", category: "MCP" },
    ]);
  });

  it("listAgents lists this workspace's agents and attached Shared ones, tagged with scope", async () => {
    seedDb(
      seedScoped("agent", (id) => ({
        description: `${id} description`,
        modelId: "m1",
        providerId: "p1",
      })),
    );

    expect(await callTool(tools.listAgents, {})).toEqual([
      {
        id: "agent-mine",
        name: "agent-mine",
        description: "agent-mine description",
        modelId: "m1",
        providerId: "p1",
        scope: "workspace",
      },
      {
        id: "agent-shared",
        name: "agent-shared",
        description: "agent-shared description",
        modelId: "m1",
        providerId: "p1",
        scope: "organization",
      },
    ]);
  });

  it("leaves an archived Agent out of listAgents and getAgent", async () => {
    seedDb({
      agent: [
        row("agent-mine", mine),
        row("agent-archived", mine, { archivedAt: "2026-01-01" }),
      ],
    });

    expect((await callTool(tools.listAgents, {})) as { id: string }[]).toEqual([
      expect.objectContaining({ id: "agent-mine" }),
    ]);
    expect(
      await callTool(tools.getAgent, { agentId: "agent-archived", label: "A" }),
    ).toEqual({ error: "Agent not found" });
  });

  describe("getAgent", () => {
    beforeEach(() => {
      seedDb(seedScoped("agent", () => ({ avatarKey: "agents/a.png" })));
    });

    it("returns every field but the avatar key, tagged with scope, with a link", async () => {
      expect(
        await callTool(tools.getAgent, { agentId: "agent-mine", label: "A" }),
      ).toEqual({
        ...row("agent-mine", mine),
        scope: "workspace",
        url: "http://localhost:3000/org-1/workspace/ws-1/agents/agent-mine",
      });
    });

    it("returns an attached Shared agent", async () => {
      expect(
        await callTool(tools.getAgent, { agentId: "agent-shared", label: "A" }),
      ).toMatchObject({ id: "agent-shared", scope: "organization" });
    });

    it.each([
      "agent-elsewhere",
      "agent-unattached",
      "agent-other-org",
      "missing",
    ])("does not find %s", async (agentId) => {
      expect(await callTool(tools.getAgent, { agentId, label: "A" })).toEqual({
        error: "Agent not found",
      });
    });
  });
});
