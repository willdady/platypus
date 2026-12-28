import { describe, it, expect, vi, beforeEach } from "vitest";
import type { z } from "zod";
import { callTool } from "../test-utils.ts";

vi.mock("../services/agent.ts", () => ({
  createAgent: vi.fn(),
  updateAgent: vi.fn(),
  archiveAgent: vi.fn(),
}));

import { createAgentManagementTools } from "./agent-management.ts";
import {
  createAgent as createAgentRow,
  updateAgent as updateAgentRow,
  archiveAgent as archiveAgentRow,
} from "../services/agent.ts";
import { ConflictError, LockedError, NotFoundError } from "../errors.ts";

const workspaceId = "ws-1";
const orgId = "org-1";
const frontendUrl = "http://localhost:3000/";
const scope = { kind: "workspace", ctx: { orgId, workspaceId } };

const row = (over: Record<string, unknown> = {}) =>
  ({
    row: { id: "a1", name: "Agent", avatarKey: "avatars/a1.png", ...over },
  }) as never;

const createInput = {
  name: "Agent",
  providerId: "p1",
  modelId: "alias:fast",
  maxSteps: 5,
};

describe("createAgentManagementTools", () => {
  let tools: ReturnType<typeof createAgentManagementTools>;

  beforeEach(() => {
    vi.clearAllMocks();
    tools = createAgentManagementTools(workspaceId, orgId, frontendUrl);
  });

  it("returns the expected tool names, including Agent Discovery's read tools", () => {
    expect(Object.keys(tools)).toEqual([
      "listToolSets",
      "listModelProviders",
      "listAgents",
      "getAgent",
      "createAgent",
      "updateAgent",
      "archiveAgent",
    ]);
  });

  it.each(["createAgent", "updateAgent"] as const)(
    "tells the model what the %s name and description limits are",
    (toolName) => {
      const fields = (
        tools[toolName].inputSchema as z.ZodObject<{
          name: z.ZodOptional<z.ZodString> | z.ZodString;
          description: z.ZodOptional<z.ZodString> | z.ZodString;
        }>
      ).shape;

      expect(fields.name.description).toContain("3 to 30 characters");
      expect(fields.description.description).toContain(
        "What the agent does, what input it expects, and what it returns.",
      );
      expect(fields.description.description).toContain("1 to 1024 characters");
    },
  );

  it("says the description is required when creating", () => {
    expect(tools.createAgent.description).toMatch(/description is required/);
    const fields = (
      tools.createAgent.inputSchema as z.ZodObject<{
        description: z.ZodString;
      }>
    ).shape;
    expect(fields.description.description).toMatch(/Required/);
  });

  it.each(["createAgent", "updateAgent"] as const)(
    "no longer offers an Input placeholder on %s",
    (toolName) => {
      const shape = (
        tools[toolName].inputSchema as z.ZodObject<Record<string, z.ZodType>>
      ).shape;
      expect(shape).not.toHaveProperty("inputPlaceholder");
    },
  );

  it("lets the model set Web search on create and update, off unless asked", () => {
    const createSchema = tools.createAgent.inputSchema as z.ZodObject<
      Record<string, z.ZodType>
    >;
    const updateSchema = tools.updateAgent.inputSchema as z.ZodObject<
      Record<string, z.ZodType>
    >;
    const createWithDescription = {
      ...createInput,
      description: "A test agent",
    };
    const created = createSchema.parse(createWithDescription);
    expect(created).toMatchObject({ search: false });
    expect(
      createSchema.parse({
        ...createWithDescription,
        search: true,
      }),
    ).toMatchObject({ search: true });
    expect(
      updateSchema.parse({
        agentId: "a1",
        label: "Agent",
        search: true,
      }),
    ).toEqual({ agentId: "a1", label: "Agent", search: true });
    expect(
      updateSchema.parse({ agentId: "a1", label: "Agent" }),
    ).not.toHaveProperty("search");
  });

  describe("createAgent", () => {
    it("creates in this workspace and returns the row without its avatar key, with a link", async () => {
      vi.mocked(createAgentRow).mockResolvedValueOnce(row());

      expect(await callTool(tools.createAgent, createInput)).toEqual({
        id: "a1",
        name: "Agent",
        url: "http://localhost:3000/org-1/workspace/ws-1/agents/a1",
      });
      expect(createAgentRow).toHaveBeenCalledWith(
        { orgId, workspaceId },
        createInput,
      );
    });

    it("returns a rejected write as-is", async () => {
      vi.mocked(createAgentRow).mockResolvedValueOnce({
        error: "Circular dependency detected",
      });

      expect(await callTool(tools.createAgent, createInput)).toEqual({
        error: "Circular dependency detected",
      });
    });
  });

  describe("updateAgent", () => {
    it("updates at workspace scope without the display label and returns the shaped row", async () => {
      vi.mocked(updateAgentRow).mockResolvedValueOnce(row({ name: "New" }));

      expect(
        await callTool(tools.updateAgent, {
          agentId: "a1",
          label: "Agent",
          name: "New",
        }),
      ).toEqual({
        id: "a1",
        name: "New",
        url: "http://localhost:3000/org-1/workspace/ws-1/agents/a1",
      });
      expect(updateAgentRow).toHaveBeenCalledWith(scope, "a1", { name: "New" });
    });

    it("sets and clears the Reasoning controls", async () => {
      vi.mocked(updateAgentRow).mockResolvedValue(row());
      const set = {
        reasoningThinking: true,
        reasoningEffort: "high",
        thinkingBudget: 2048,
      };
      const clear = {
        reasoningThinking: null,
        reasoningEffort: null,
        thinkingBudget: null,
      };

      for (const fields of [set, clear]) {
        await callTool(tools.updateAgent, {
          agentId: "a1",
          label: "Agent",
          ...fields,
        });
        expect(updateAgentRow).toHaveBeenLastCalledWith(scope, "a1", fields);
      }
    });

    it("sets Web search through the Agent Management tool", async () => {
      vi.mocked(updateAgentRow).mockResolvedValueOnce(row({ search: true }));

      await callTool(tools.updateAgent, {
        agentId: "a1",
        label: "Agent",
        search: true,
      });

      expect(updateAgentRow).toHaveBeenCalledWith(scope, "a1", {
        search: true,
      });
    });

    it("returns a rejected write as-is", async () => {
      vi.mocked(updateAgentRow).mockResolvedValueOnce({
        error: "Circular dependency detected",
      });

      expect(
        await callTool(tools.updateAgent, {
          agentId: "a1",
          label: "Agent",
          subAgentIds: ["a1"],
        }),
      ).toEqual({ error: "Circular dependency detected" });
    });
  });

  describe.each([
    {
      name: "updateAgent",
      service: updateAgentRow,
      call: (t: typeof tools) =>
        callTool(t.updateAgent, { agentId: "a1", label: "Agent", name: "X" }),
    },
    {
      name: "archiveAgent",
      service: archiveAgentRow,
      call: (t: typeof tools) =>
        callTool(t.archiveAgent, { agentId: "a1", label: "Agent" }),
    },
  ])("$name refusals", ({ service, call }) => {
    it.each([
      new NotFoundError("Agent not found"),
      new LockedError("This agent is managed at the organization level"),
    ])("reports $name to the model as an error result", async (error) => {
      vi.mocked(service).mockRejectedValueOnce(error);

      expect(await call(tools)).toEqual({ error: error.message });
    });

    it("lets any other failure throw", async () => {
      vi.mocked(service).mockRejectedValueOnce(new Error("connection lost"));

      await expect(call(tools)).rejects.toThrow("connection lost");
    });
  });

  describe("archiveAgent", () => {
    it("archives at workspace scope", async () => {
      vi.mocked(archiveAgentRow).mockResolvedValueOnce();

      expect(
        await callTool(tools.archiveAgent, { agentId: "a1", label: "Agent" }),
      ).toEqual({ success: true });
      expect(archiveAgentRow).toHaveBeenCalledWith(scope, "a1");
    });

    it("reports an agent still used by a Trigger to the model as an error result", async () => {
      const error = new ConflictError(
        'Cannot archive: this agent is used by 1 trigger ("Nightly"). Delete it or switch it to another agent first.',
      );
      vi.mocked(archiveAgentRow).mockRejectedValueOnce(error);

      expect(
        await callTool(tools.archiveAgent, { agentId: "a1", label: "Agent" }),
      ).toEqual({ error: error.message });
    });
  });
});
