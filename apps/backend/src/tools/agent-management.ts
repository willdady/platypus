import { tool, type Tool } from "ai";
import { z } from "zod";
import {
  AGENT_DESCRIPTION_MAX_LENGTH,
  AGENT_DESCRIPTION_MIN_LENGTH,
  AGENT_NAME_MAX_LENGTH,
  AGENT_NAME_MIN_LENGTH,
  agentBaseSchema,
} from "@platypus/schemas";
import {
  archiveAgent as archiveAgentRow,
  createAgent as createAgentRow,
  updateAgent as updateAgentRow,
} from "../services/agent.ts";
import type { ScopeContext } from "../scope.ts";
import { buildResourceUrl } from "../utils/resource-url.ts";
import { asToolResult } from "./tool-result.ts";
import {
  createGetAgentTool,
  createListAgentsTool,
  createListModelProvidersTool,
  createListToolSetsTool,
} from "./agent-discovery.ts";

const agentFields = agentBaseSchema.shape;

const INSTRUCTIONS_DESCRIPTION =
  "The agent's own instructions — how it should behave. Platypus composes the full system prompt around this, adding workspace and user context, memories, Skills, sub-agents and the provider's security guardrails, so do not restate those here.";

const MODEL_ID_DESCRIPTION =
  "Model ID to use, exactly as listModelProviders returned it — including an 'alias:<name>' value, which must not be replaced with the vendor model id it points at.";

const NAME_LIMIT = `${AGENT_NAME_MIN_LENGTH} to ${AGENT_NAME_MAX_LENGTH} characters`;

const NAME_DESCRIPTION = `Agent display name (${NAME_LIMIT})`;

const DESCRIPTION_DESCRIPTION =
  "What the agent does, what input it expects, and what it returns.";

const DESCRIPTION_LIMIT = `${AGENT_DESCRIPTION_MIN_LENGTH} to ${AGENT_DESCRIPTION_MAX_LENGTH} characters`;

const SEARCH_DESCRIPTION =
  "Whether the agent can search the web, using the Provider's Web search setting. Off by default.";

export function createAgentManagementTools(
  workspaceId: string,
  orgId: string,
  frontendUrl: string,
): Record<string, Tool> {
  const ctx: ScopeContext = { orgId, workspaceId };
  const scope = { kind: "workspace" as const, ctx };

  const createAgent = tool({
    description:
      "Create a new agent in the current workspace. The name is " +
      `${NAME_LIMIT} and the description is required. Returns the created agent.`,
    inputSchema: z.object({
      name: agentFields.name.describe(NAME_DESCRIPTION),
      description: agentFields.description.describe(
        `${DESCRIPTION_DESCRIPTION} Required (${DESCRIPTION_LIMIT}).`,
      ),
      providerId: agentFields.providerId.describe("Provider ID to use"),
      modelId: agentFields.modelId.describe(MODEL_ID_DESCRIPTION),
      instructions: agentFields.instructions.describe(INSTRUCTIONS_DESCRIPTION),
      maxSteps: agentFields.maxSteps.describe("Max agentic steps, at least 1"),
      temperature: agentFields.temperature.describe("Sampling temperature"),
      topP: agentFields.topP.describe("Top-p sampling"),
      topK: agentFields.topK.describe("Top-k sampling"),
      seed: agentFields.seed.describe("Random seed"),
      presencePenalty: agentFields.presencePenalty.describe("Presence penalty"),
      frequencyPenalty:
        agentFields.frequencyPenalty.describe("Frequency penalty"),
      reasoningThinking: agentFields.reasoningThinking.describe(
        "Thinking on or off, on a native Provider or where the model's Reasoning map has a switch; null for the model default",
      ),
      reasoningEffort: agentFields.reasoningEffort.describe(
        "Reasoning effort step, on a native Provider or where the model's Reasoning map declares it; null for the model default",
      ),
      thinkingBudget: agentFields.thinkingBudget.describe(
        "Most reasoning tokens per reply, where the model's Reasoning map names a budget field; null to clear",
      ),
      search: agentFields.search.describe(SEARCH_DESCRIPTION),
      toolSetIds: agentFields.toolSetIds.describe("Tool set IDs to assign"),
      skillIds: agentFields.skillIds.describe("Skill IDs to assign"),
      subAgentIds: agentFields.subAgentIds.describe("Sub-agent IDs to assign"),
      inputPlaceholder: agentFields.inputPlaceholder.describe(
        "Placeholder text for session input",
      ),
    }),
    execute: async (data) => {
      const result = await createAgentRow(ctx, data);
      if ("error" in result) return result;

      const { avatarKey: _, ...rest } = result.row;
      const url = buildResourceUrl(
        frontendUrl,
        orgId,
        workspaceId,
        `agents/${result.row.id}`,
      );
      return { ...rest, url };
    },
  });

  const updateAgent = tool({
    description:
      "Update an existing agent by ID. agentId and label are required; every " +
      "other field is optional. When given, " +
      `the name is ${NAME_LIMIT} and the description is ${DESCRIPTION_LIMIT}.`,
    inputSchema: z.object({
      agentId: z.string().describe("The ID of the agent to update"),
      label: z.string().describe("The agent name (for display purposes)"),
      name: agentFields.name.optional().describe(NAME_DESCRIPTION),
      description: agentFields.description
        .optional()
        .describe(`${DESCRIPTION_DESCRIPTION} (${DESCRIPTION_LIMIT}).`),
      providerId: agentFields.providerId
        .optional()
        .describe("Provider ID to use"),
      modelId: agentFields.modelId.optional().describe(MODEL_ID_DESCRIPTION),
      instructions: agentFields.instructions.describe(INSTRUCTIONS_DESCRIPTION),
      maxSteps: agentFields.maxSteps.describe("Max agentic steps, at least 1"),
      temperature: agentFields.temperature.describe("Sampling temperature"),
      topP: agentFields.topP.describe("Top-p sampling"),
      topK: agentFields.topK.describe("Top-k sampling"),
      seed: agentFields.seed.describe("Random seed"),
      presencePenalty: agentFields.presencePenalty.describe("Presence penalty"),
      frequencyPenalty:
        agentFields.frequencyPenalty.describe("Frequency penalty"),
      reasoningThinking: agentFields.reasoningThinking.describe(
        "Thinking on or off, on a native Provider or where the model's Reasoning map has a switch; null for the model default",
      ),
      reasoningEffort: agentFields.reasoningEffort.describe(
        "Reasoning effort step, on a native Provider or where the model's Reasoning map declares it; null for the model default",
      ),
      thinkingBudget: agentFields.thinkingBudget.describe(
        "Most reasoning tokens per reply, where the model's Reasoning map names a budget field; null to clear",
      ),
      search: agentFields.search
        .unwrap()
        .optional()
        .describe(SEARCH_DESCRIPTION),
      toolSetIds: agentFields.toolSetIds.describe("Tool set IDs to assign"),
      skillIds: agentFields.skillIds.describe("Skill IDs to assign"),
      subAgentIds: agentFields.subAgentIds.describe("Sub-agent IDs to assign"),
      inputPlaceholder: agentFields.inputPlaceholder.describe(
        "Placeholder text for session input",
      ),
    }),
    execute: async ({ agentId, label: _label, ...data }) =>
      asToolResult(async () => {
        const result = await updateAgentRow(scope, agentId, data);
        if ("error" in result) return result;

        const { avatarKey: _, ...rest } = result.row;
        const url = buildResourceUrl(
          frontendUrl,
          orgId,
          workspaceId,
          `agents/${agentId}`,
        );
        return { ...rest, url };
      }),
  });

  const archiveAgent = tool({
    description:
      "Archive an agent by ID. Its Sessions are kept, and the Workspace Owner can restore it later.",
    inputSchema: z.object({
      agentId: z.string().describe("The ID of the agent to archive"),
      label: z.string().describe("The agent name (for display purposes)"),
    }),
    execute: async ({ agentId }) =>
      asToolResult(async () => {
        await archiveAgentRow(scope, agentId);
        return { success: true };
      }),
  });

  return {
    listToolSets: createListToolSetsTool(ctx),
    listModelProviders: createListModelProvidersTool(ctx),
    listAgents: createListAgentsTool(ctx),
    getAgent: createGetAgentTool(ctx, frontendUrl),
    createAgent,
    updateAgent,
    archiveAgent,
  };
}
