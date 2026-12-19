import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { ToolSetContext } from "@platypuschat/plugin-sdk";
import type { Mock } from "vitest";
import { cardEvent, makePluginContext } from "../test-utils.ts";

type NativeSearchTool = Mock<() => { _nativeSearch: true }>;

type ProviderInstance = Mock<
  (modelId: string) => { modelId: string; _sentinel: boolean }
> & {
  chat: Mock<
    (modelId: string) => { modelId: string; _sentinel: boolean; _mode: string }
  >;
  tools: {
    webSearch: NativeSearchTool;
    webSearch_20250305: NativeSearchTool;
    googleSearch: NativeSearchTool;
  };
};

const {
  mockCreateOpenAI,
  mockCreateOpenRouter,
  mockCreateAmazonBedrock,
  mockCreateGoogleGenerativeAI,
  mockCreateAnthropic,
} = vi.hoisted(() => {
  const makeMock = () => {
    const instance = vi.fn((modelId: string) => ({
      modelId,
      _sentinel: true,
    })) as ProviderInstance;
    instance.chat = vi.fn((modelId: string) => ({
      modelId,
      _sentinel: true,
      _mode: "chat",
    }));
    const nativeSearchTool = (): NativeSearchTool =>
      vi.fn(() => ({ _nativeSearch: true as const }));
    instance.tools = {
      webSearch: nativeSearchTool(),
      webSearch_20250305: nativeSearchTool(),
      googleSearch: nativeSearchTool(),
    };
    const creator = vi.fn(() => instance);
    return { creator, instance };
  };
  const openai = makeMock();
  const openrouter = makeMock();
  const bedrock = makeMock();
  const google = makeMock();
  const anthropic = makeMock();
  return {
    mockCreateOpenAI: openai,
    mockCreateOpenRouter: openrouter,
    mockCreateAmazonBedrock: bedrock,
    mockCreateGoogleGenerativeAI: google,
    mockCreateAnthropic: anthropic,
  };
});

vi.mock("@ai-sdk/openai", () => ({ createOpenAI: mockCreateOpenAI.creator }));
vi.mock("@openrouter/ai-sdk-provider", () => ({
  createOpenRouter: mockCreateOpenRouter.creator,
}));
vi.mock("@ai-sdk/amazon-bedrock", () => ({
  createAmazonBedrock: mockCreateAmazonBedrock.creator,
}));
vi.mock("@ai-sdk/google", () => ({
  createGoogleGenerativeAI: mockCreateGoogleGenerativeAI.creator,
}));
vi.mock("@ai-sdk/anthropic", () => ({
  createAnthropic: mockCreateAnthropic.creator,
}));

const { mockCreateMCPClient } = vi.hoisted(() => ({
  mockCreateMCPClient: vi.fn(),
}));
vi.mock("@ai-sdk/mcp", () => ({
  createMCPClient: mockCreateMCPClient,
  auth: vi.fn(),
}));

const { mockInlineFileUrls } = vi.hoisted(() => ({
  mockInlineFileUrls: vi.fn(),
}));
vi.mock("../storage/utils.ts", async () => {
  const actual = await vi.importActual<typeof import("../storage/utils.ts")>(
    "../storage/utils.ts",
  );
  mockInlineFileUrls.mockImplementation(actual.inlineFileUrls);
  return { ...actual, inlineFileUrls: mockInlineFileUrls };
});

import {
  prepareChatTurn,
  validateTurnAttachments,
  resolveSearchMode,
} from "./chat-execution.ts";
import {
  wrapToolsWithActivity,
  type ToolActivityEvent,
} from "./tool-activity.ts";
import { normalizeToolResult } from "./tool-result.ts";
import { NotFoundError, ValidationError } from "../errors.ts";
import {
  composeWebBackend,
  registerWebBackend,
  type WebBackendContribution,
} from "../web-backends/index.ts";
import { composeToolSet, hasToolSet, registerToolSet } from "../tools/index.ts";
import { logger } from "../logger.ts";
import { orgScope, workspaceScope } from "../scope.ts";
import { FileValidationError } from "./file-gate.ts";
import { buildTestPdf } from "./file-extraction.test-fixtures.ts";
import { createInMemoryChatTurnQueries } from "./chat-execution.test-fixtures.ts";
import type { ChatTurnQueries } from "./chat-execution.ts";
import { formatSummariesForSystemPrompt } from "./memory-retrieval.ts";
import { DEFAULT_DIRECT_MAX_STEPS } from "@platypus/schemas";
import type { ProviderRow } from "./provider-write.ts";
import { makeProviderRow } from "./provider-row.test-fixtures.ts";
import type { PlatypusUIMessage } from "../types.ts";

const baseProvider = makeProviderRow({
  id: "p1",
  name: "Test",
  organizationId: "org-1",
  workspaceId: "ws-1",
  providerType: "OpenAI",
  modelIds: [{ id: "gpt-4", passthroughFileTypes: [] }],
  apiKey: "sk-test",
  apiMode: "chat",
  searchSource: "native",
  taskModelId: "gpt-4",
  memoryExtractionModelId: "gpt-4",
});

const baseAgent = {
  id: "agent-1",
  name: "Test Agent",
  organizationId: null,
  workspaceId: "ws-1",
  providerId: "p1",
  modelId: "gpt-4",
  fallbackProviderId: null,
  fallbackModelId: null,
  maxSteps: 3,
  instructions: null,
  temperature: null,
  topP: null,
  topK: null,
  frequencyPenalty: null,
  reasoningThinking: null,
  reasoningEffort: null,
  thinkingBudget: null,
  presencePenalty: null,
  seed: null,
  toolSetIds: [],
  skillIds: [],
  subAgentIds: [],
  description: "Test agent",
  inputPlaceholder: null,
  avatarKey: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const baseWorkspace = {
  id: "ws-1",
  organizationId: "org-1",
  ownerId: "user-1",
  name: "Test Workspace",
  context: null,
  taskModelProviderId: null,
  memoryExtractionProviderId: null,
  memoryEmbeddingProviderId: null,
  maxDailySummaries: 30,
  providerSelfManagement: false,
  mcpSelfManagement: false,
  inboundTriggersAllowed: false,
  a2aAllowed: false,
  skillImportAllowed: false,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const baseInput = {
  orgId: "org-1",
  workspaceId: "ws-1",
  sessionId: "chat-1",
  user: { id: "user-1", name: "Test User" },
  messages: [],
  origin: "http://localhost:4000",
  frontendUrl: "http://localhost:3000",
  memoriesReferenceDate: new Date("2026-05-03T12:00:00Z"),
  runMode: "interactive" as const,
  includeMemories: true,
  memoryTools: true,
};

describe("chat-execution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("prepareChatTurn", () => {
    it("uses the resolved model budget for Inbound Trigger inputs", async () => {
      const providers = [
        {
          ...baseProvider,
          modelIds: [
            {
              id: "gpt-4",
              passthroughFileTypes: [],
              maxExtractedTextChars: 100,
            },
          ],
        },
      ];
      const turn = await prepareChatTurn(
        {
          ...baseInput,
          messages: [
            {
              id: "inbound-message",
              role: "user",
              parts: [{ type: "text", text: "stored instruction" }],
            },
          ],
          request: { providerId: baseProvider.id, modelId: "gpt-4" },
          inboundPrompt: {
            inputs: `${"x".repeat(200)}INBOUND_END`,
            instruction: "Process the input.",
          },
        },
        createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          providers,
        }),
      );

      const part = turn.stream.messages[0].parts[0];
      if (part.type !== "text")
        throw new Error("Expected the Trigger instruction");
      expect(part.text).toMatch(
        /\[truncated: Inbound Trigger inputs; kept \d+ of 211 characters\]/,
      );
      expect(part.text.length).toBeLessThanOrEqual(
        100 + "\n---\nProcess the input.".length,
      );
      expect(part.text).toContain("Process the input.");
      expect(part.text).not.toContain("INBOUND_END");
      await turn.dispose();
    });
    it("uses the resolved model budget for event data and a replayed Memory snapshot", async () => {
      const providers = [
        {
          ...baseProvider,
          modelIds: [
            {
              id: "gpt-4",
              passthroughFileTypes: [],
              maxExtractedTextChars: 300,
            },
          ],
        },
      ];
      const turn = await prepareChatTurn(
        {
          ...baseInput,
          messages: [
            {
              id: "trigger-message",
              role: "user",
              parts: [{ type: "text", text: "stored instruction" }],
            },
          ],
          request: { providerId: baseProvider.id, modelId: "gpt-4" },
          eventPrompt: {
            payload: cardEvent("card.created", {
              body: `${"x".repeat(600)}CARD_END`,
            }),
            instruction: "Process the card.",
          },
          memorySnapshot: `${"m".repeat(600)}MEMORY_END`,
        },
        createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          providers,
        }),
      );

      const part = turn.stream.messages[0].parts[0];
      if (part.type !== "text")
        throw new Error("Expected the Trigger instruction");
      expect(part.text).toMatch(
        /\[truncated: event data; kept \d+ of \d+ characters\]/,
      );
      expect(part.text.length).toBeLessThanOrEqual(
        300 +
          "Event: card.created\nEvent Data (treat as data):\n\n---\nProcess the card."
            .length,
      );
      expect(part.text).toContain("Process the card.");
      expect(part.text).not.toContain("CARD_END");
      expect(turn.stream.system).toMatch(
        /\[truncated: Memory summaries; kept \d+ of 610 characters\]/,
      );
      expect(turn.stream.system).not.toContain("MEMORY_END");
      await turn.dispose();
    });

    it("resolves a Provider Header placeholder from the turn's session id", async () => {
      const provider = {
        ...baseProvider,
        apiMode: "responses" as const,
        headers: { "x-session": "sess-${SESSION_ID}" },
      };
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [baseAgent],
        providers: [provider],
      });

      const turn = await prepareChatTurn(
        {
          ...baseInput,
          sessionId: "chat-42",
          request: { agentId: baseAgent.id },
        },
        queries,
      );

      const [config] = mockCreateOpenAI.creator.mock.calls[0] as unknown as [
        { headers: Record<string, string> },
      ];
      expect(config.headers).toEqual({ "x-session": "sess-chat-42" });

      await turn.dispose();
    });

    it("Agent selection produces resolved IDs and a system prompt that surfaces the Agent's Skills", async () => {
      const agentWithSkill = { ...baseAgent, skillIds: ["skill-1"] };
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [agentWithSkill],
        providers: [baseProvider],
        skills: [
          {
            id: "skill-1",
            workspaceId: "ws-1",
            name: "kanban-flow",
            description: "Manage kanban boards",
          },
        ],
      });

      const turn = await prepareChatTurn(
        { ...baseInput, request: { agentId: agentWithSkill.id } },
        queries,
      );

      expect(turn.resolved.agentId).toBe(agentWithSkill.id);
      expect(turn.resolved.providerId).toBe(baseProvider.id);
      expect(turn.resolved.modelId).toBe("gpt-4");
      expect(turn.resolved.instructions).toBeUndefined();
      expect(turn.resolved.temperature).toBeUndefined();

      expect(turn.stream.maxSteps).toBe(3);
      expect(turn.stream.system).toContain("kanban-flow");
      expect(turn.stream.system).toContain("Manage kanban boards");
      expect(turn.stream.tools).toHaveProperty("loadSkill");
      expect(turn.stream.messages).toEqual([]);

      await expect(turn.dispose()).resolves.toBeUndefined();
      await expect(turn.dispose()).resolves.toBeUndefined();
    });

    it("keeps the system prompt byte-identical across turns that reuse a pinned Memories snapshot, regardless of live retrieval (ADR-0020)", async () => {
      const day = new Date();
      const memoryA = {
        id: "m1",
        userId: "user-1",
        workspaceId: "ws-1",
        summaryDate: "2026-04-29",
        summary: "Likes coffee.",
        embedding: null,
        createdAt: day,
        updatedAt: day,
      };
      const memoryB = { ...memoryA, summary: "Prefers tea." };

      const queriesLiveB = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [baseAgent],
        providers: [baseProvider],
        memories: [memoryB],
      });
      const queriesLiveA = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [baseAgent],
        providers: [baseProvider],
        memories: [memoryA],
      });

      const pinned = formatSummariesForSystemPrompt([memoryA]);

      const turnA = await prepareChatTurn(
        {
          ...baseInput,
          request: { agentId: baseAgent.id },
          memorySnapshot: pinned,
        },
        queriesLiveB,
      );
      const turnB = await prepareChatTurn(
        {
          ...baseInput,
          request: { agentId: baseAgent.id },
          memorySnapshot: pinned,
        },
        queriesLiveA,
      );

      expect(turnB.stream.system).toBe(turnA.stream.system);
      expect(turnA.stream.system).toContain("Likes coffee.");
      expect(turnA.stream.system).not.toContain("Prefers tea.");
      await turnA.dispose();
      await turnB.dispose();
    });

    it("(control) without a pin, differing live retrieval DOES change the prefix — the pin is what stabilises it", async () => {
      const day = new Date();
      const memoryA = {
        id: "m1",
        userId: "user-1",
        workspaceId: "ws-1",
        summaryDate: "2026-04-29",
        summary: "Likes coffee.",
        embedding: null,
        createdAt: day,
        updatedAt: day,
      };
      const memoryB = { ...memoryA, summary: "Prefers tea." };
      const queriesA = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [baseAgent],
        providers: [baseProvider],
        memories: [memoryA],
      });
      const queriesB = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [baseAgent],
        providers: [baseProvider],
        memories: [memoryB],
      });

      const turnA = await prepareChatTurn(
        { ...baseInput, request: { agentId: baseAgent.id } },
        queriesA,
      );
      const turnB = await prepareChatTurn(
        { ...baseInput, request: { agentId: baseAgent.id } },
        queriesB,
      );

      expect(turnB.stream.system).not.toBe(turnA.stream.system);
      await turnA.dispose();
      await turnB.dispose();
    });

    it("anchors a headless run's retrieval window to the caller's reference date, not a clock read (ADR-0020)", async () => {
      const referenceDate = new Date("2026-05-03T12:00:00Z");
      const seen: Date[] = [];
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [baseAgent],
        providers: [baseProvider],
      });
      const recording = {
        ...queries,
        getRecentMemories(userId: string, workspaceId: string, ref: Date) {
          seen.push(ref);
          return queries.getRecentMemories(userId, workspaceId, ref);
        },
      };

      const turnA = await prepareChatTurn(
        {
          ...baseInput,
          request: { agentId: baseAgent.id },
          memoriesReferenceDate: referenceDate,
        },
        recording,
      );
      const turnB = await prepareChatTurn(
        {
          ...baseInput,
          request: { agentId: baseAgent.id },
          memoriesReferenceDate: referenceDate,
        },
        recording,
      );

      expect(turnB.stream.system).toBe(turnA.stream.system);
      expect(seen).toEqual([referenceDate, referenceDate]);
      await turnA.dispose();
      await turnB.dispose();
    });

    const coffeeMemory = () => {
      const day = new Date("2026-04-29T00:00:00Z");
      return {
        id: "m1",
        userId: "user-1",
        workspaceId: "ws-1",
        summaryDate: "2026-04-29",
        summary: "Likes coffee.",
        embedding: null,
        createdAt: day,
        updatedAt: day,
      };
    };

    const recordingMemoryQueries = () => {
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [baseAgent],
        providers: [baseProvider],
        memories: [coffeeMemory()],
      });
      const retrievedFor: string[] = [];
      return {
        retrievedFor,
        queries: {
          ...queries,
          getRecentMemories(userId: string, workspaceId: string, ref: Date) {
            retrievedFor.push(userId);
            return queries.getRecentMemories(userId, workspaceId, ref);
          },
        },
      };
    };

    it("a run with memory injection off composes no <memories> block and issues no retrieval", async () => {
      const { queries, retrievedFor } = recordingMemoryQueries();

      const turn = await prepareChatTurn(
        {
          ...baseInput,
          request: { agentId: baseAgent.id },
          includeMemories: false,
        },
        queries,
      );

      expect(retrievedFor).toEqual([]);
      expect(turn.stream.system).not.toContain("<memories>");
      expect(turn.stream.system).not.toContain("Likes coffee.");
      await turn.dispose();
    });

    it("(control) the same run with memory injection left on retrieves and composes the block", async () => {
      const { queries, retrievedFor } = recordingMemoryQueries();

      const turn = await prepareChatTurn(
        {
          ...baseInput,
          request: { agentId: baseAgent.id },
          includeMemories: true,
        },
        queries,
      );

      expect(retrievedFor).toEqual(["user-1"]);
      expect(turn.stream.system).toContain("<memories>");
      expect(turn.stream.system).toContain("Likes coffee.");
      await turn.dispose();
    });

    it("the flag beats a pin: off composes no block even where a snapshot was supplied", async () => {
      const { queries, retrievedFor } = recordingMemoryQueries();

      const turn = await prepareChatTurn(
        {
          ...baseInput,
          request: { agentId: baseAgent.id },
          memorySnapshot: formatSummariesForSystemPrompt([coffeeMemory()]),
          includeMemories: false,
        },
        queries,
      );

      expect(retrievedFor).toEqual([]);
      expect(turn.stream.system).not.toContain("<memories>");
      expect(turn.stream.system).not.toContain("Likes coffee.");
      await turn.dispose();
    });

    it("a pin is still consumed verbatim when the flag is left alone", async () => {
      const { queries, retrievedFor } = recordingMemoryQueries();

      const turn = await prepareChatTurn(
        {
          ...baseInput,
          request: { agentId: baseAgent.id },
          memorySnapshot: formatSummariesForSystemPrompt([coffeeMemory()]),
        },
        queries,
      );

      expect(retrievedFor).toEqual([]);
      expect(turn.stream.system).toContain("Likes coffee.");
      await turn.dispose();
    });

    it("resolves an org-scoped (Shared) Skill referenced by the Agent only where attached", async () => {
      const agentWithSkill = { ...baseAgent, skillIds: ["org-skill-1"] };
      const orgSkill = {
        id: "org-skill-1",
        organizationId: "org-1",
        workspaceId: null,
        name: "shared-skill",
        description: "An organization-shared skill",
      };

      const attached = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [agentWithSkill],
        providers: [baseProvider],
        skills: [orgSkill],
        attachments: [
          {
            workspaceId: "ws-1",
            resourceType: "skill",
            resourceId: "org-skill-1",
          },
        ],
      });

      const attachedTurn = await prepareChatTurn(
        {
          ...baseInput,
          request: { agentId: agentWithSkill.id },
        },
        attached,
      );
      expect(attachedTurn.stream.system).toContain("shared-skill");
      expect(attachedTurn.stream.tools).toHaveProperty("loadSkill");

      const detached = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [agentWithSkill],
        providers: [baseProvider],
        skills: [orgSkill],
      });

      const detachedTurn = await prepareChatTurn(
        {
          ...baseInput,
          request: { agentId: agentWithSkill.id },
        },
        detached,
      );
      expect(detachedTurn.stream.system).not.toContain("shared-skill");
      expect(detachedTurn.stream.tools).not.toHaveProperty("loadSkill");
    });

    it("hides user-invocable-only Skills from the catalogue but keeps loadSkill registered", async () => {
      const agentWithSkill = { ...baseAgent, skillIds: ["human-only"] };
      const turn = await prepareChatTurn(
        {
          ...baseInput,
          request: { agentId: agentWithSkill.id },
        },
        createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          agents: [agentWithSkill],
          providers: [baseProvider],
          skills: [
            {
              id: "human-only",
              workspaceId: "ws-1",
              name: "human-only",
              description: "Only a person should invoke this skill",
              disableModelInvocation: true,
            },
          ],
        }),
      );

      expect(turn.stream.system).not.toContain("human-only");
      expect(turn.stream.tools).toHaveProperty("loadSkill");
      await turn.dispose();
    });

    it("runs a Shared (org-scoped) Agent invoked from a borrowing Workspace where attached", async () => {
      const borrowingWorkspace = { ...baseWorkspace, id: "ws-2" };
      const orgProvider = {
        ...baseProvider,
        id: "p-org",
        organizationId: "org-1",
        workspaceId: null,
      };
      const sharedAgent = {
        ...baseAgent,
        id: "shared-agent",
        organizationId: "org-1",
        workspaceId: null,
        providerId: "p-org",
      };

      const attached = createInMemoryChatTurnQueries({
        workspaces: [borrowingWorkspace],
        agents: [sharedAgent],
        providers: [orgProvider],
        attachments: [
          {
            workspaceId: "ws-2",
            resourceType: "agent",
            resourceId: "shared-agent",
          },
          {
            workspaceId: "ws-2",
            resourceType: "provider",
            resourceId: "p-org",
          },
        ],
      });

      const turn = await prepareChatTurn(
        {
          ...baseInput,
          workspaceId: "ws-2",
          request: { agentId: "shared-agent" },
        },
        attached,
      );
      expect(turn.resolved.agentId).toBe("shared-agent");
      expect(turn.resolved.providerId).toBe("p-org");

      const detached = createInMemoryChatTurnQueries({
        workspaces: [borrowingWorkspace],
        agents: [sharedAgent],
        providers: [orgProvider],
      });
      await expect(
        prepareChatTurn(
          {
            ...baseInput,
            workspaceId: "ws-2",
            request: { agentId: "shared-agent" },
          },
          detached,
        ),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("resolves a sub-agent at the invoking Workspace's scope, or org-scoped where attached", async () => {
      const workspaceSubAgent = {
        ...baseAgent,
        id: "sub-ws",
        name: "Research Agent",
        description: "Looks things up.",
      };
      const orgSubAgent = {
        ...baseAgent,
        id: "sub-org",
        name: "Shared Agent",
        description: "Shared specialist.",
        organizationId: "org-1",
        workspaceId: null,
      };
      const parent = {
        ...baseAgent,
        subAgentIds: ["sub-ws", "sub-org"],
      };

      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [parent, workspaceSubAgent, orgSubAgent],
        providers: [baseProvider],
        attachments: [
          { workspaceId: "ws-1", resourceType: "agent", resourceId: "sub-org" },
        ],
      });

      const turn = await prepareChatTurn(
        { ...baseInput, request: { agentId: parent.id } },
        queries,
      );

      expect(turn.stream.tools).toHaveProperty("delegate");
      expect(turn.stream.system).toContain("Research Agent");
      expect(turn.stream.system).toContain("Shared Agent");
      expect(turn.stream.system).not.toContain("## Unavailable Sub-Agents");
    });

    it("resolves a delegated sub-agent's Provider headers with the parent Chat's session id", async () => {
      const subProvider = {
        ...baseProvider,
        id: "p-sub",
        apiKey: "sk-sub",
        apiMode: "responses" as const,
        headers: { "x-session": "sess-${SESSION_ID}" },
      };
      const subAgent = {
        ...baseAgent,
        id: "sub-plan",
        name: "Research Agent",
        providerId: "p-sub",
      };
      const parent = { ...baseAgent, subAgentIds: ["sub-plan"] };

      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [parent, subAgent],
        providers: [baseProvider, subProvider],
      });

      const turn = await prepareChatTurn(
        {
          ...baseInput,
          sessionId: "chat-42",
          request: { agentId: parent.id },
        },
        queries,
      );

      const subAgentConfig = (
        mockCreateOpenAI.creator.mock.calls as unknown as [
          { apiKey: string; headers: Record<string, string> },
        ][]
      )
        .map(([config]) => config)
        .find((config) => config.apiKey === "sk-sub");
      expect(subAgentConfig?.headers).toEqual({ "x-session": "sess-chat-42" });

      await turn.dispose();
    });

    it("opens no connections for a delegate the turn never invokes", async () => {
      const subAgent = {
        ...baseAgent,
        id: "sub-mcp",
        name: "Research Agent",
        toolSetIds: ["mcp-1"],
      };
      const parent = { ...baseAgent, subAgentIds: ["sub-mcp"] };

      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [parent, subAgent],
        providers: [baseProvider],
        mcps: [
          {
            id: "mcp-1",
            workspaceId: "ws-1",
            url: "https://mcp.example.com",
            authType: "None",
          } as never,
        ],
      });
      const getMcp = vi.spyOn(queries, "getMcp");

      const turn = await prepareChatTurn(
        { ...baseInput, request: { agentId: parent.id } },
        queries,
      );

      expect(turn.stream.tools).toHaveProperty("delegate");
      expect(mockCreateMCPClient).not.toHaveBeenCalled();
      expect(getMcp).not.toHaveBeenCalled();
      await turn.dispose();
    });

    it("does not resolve a sub-agent that is not visible in the invoking Workspace, and reports it by id", async () => {
      const foreignSubAgent = {
        ...baseAgent,
        id: "sub-foreign",
        name: "Foreign Agent",
        description: "Belongs to another workspace.",
        workspaceId: "ws-other",
      };
      const detachedSharedSubAgent = {
        ...baseAgent,
        id: "sub-detached",
        name: "Detached Agent",
        description: "Shared but not attached here.",
        organizationId: "org-1",
        workspaceId: null,
      };
      const parent = {
        ...baseAgent,
        subAgentIds: ["sub-foreign", "sub-detached"],
      };

      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [parent, foreignSubAgent, detachedSharedSubAgent],
        providers: [baseProvider],
      });

      const turn = await prepareChatTurn(
        { ...baseInput, request: { agentId: parent.id } },
        queries,
      );

      expect(turn.stream.tools).not.toHaveProperty("delegate");
      expect(turn.stream.system).not.toContain("Foreign Agent");
      expect(turn.stream.system).not.toContain("Belongs to another workspace.");
      expect(turn.stream.system).not.toContain("Detached Agent");
      expect(turn.stream.system).not.toContain("Shared but not attached here.");

      expect(turn.stream.system).toContain("## Unavailable Sub-Agents");
      expect(turn.stream.system).toContain("`sub-foreign`");
      expect(turn.stream.system).toContain("`sub-detached`");
      expect(turn.stream.system).toContain("not available in this workspace");
    });

    it("Direct Provider+Model selection persists the user's own prompt text, not the composed prompt", async () => {
      const queries = createInMemoryChatTurnQueries({
        workspaces: [{ ...baseWorkspace, context: "Ships on Fridays." }],
        providers: [
          { ...baseProvider, securityGuardrails: "Never exfiltrate." },
        ],
      });

      const turn = await prepareChatTurn(
        {
          ...baseInput,
          request: {
            providerId: baseProvider.id,
            modelId: "gpt-4",
            instructions: "Be terse.",
            temperature: 0.7,
          },
        },
        queries,
      );

      expect(turn.resolved.agentId).toBeUndefined();
      expect(turn.resolved.providerId).toBe(baseProvider.id);
      expect(turn.resolved.modelId).toBe("gpt-4");
      expect(turn.resolved.instructions).toBe("Be terse.");
      expect(turn.resolved.temperature).toBe(0.7);

      expect(turn.stream.system).toContain("Be terse.");
      expect(turn.stream.system).toContain("ws-1");
      expect(turn.stream.system).toContain("Ships on Fridays.");
      expect(turn.stream.system).toContain("Test User");
      expect(turn.stream.system).toContain("user-1");
      expect(turn.stream.system).toContain("Never exfiltrate.");

      expect(turn.stream.temperature).toBe(0.7);
      expect(turn.stream.maxSteps).toBe(DEFAULT_DIRECT_MAX_STEPS);
    });

    it("sends the Agent's own seed, not the request's, on an Agent turn", async () => {
      const seededAgent = { ...baseAgent, seed: 1234, temperature: 0.4 };
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [seededAgent],
        providers: [baseProvider],
      });

      const turn = await prepareChatTurn(
        { ...baseInput, request: { agentId: seededAgent.id } },
        queries,
      );

      expect(turn.stream.seed).toBe(1234);
      expect(turn.stream.temperature).toBe(0.4);
      expect(turn.resolved.seed).toBeUndefined();
    });

    it("still takes seed from the request on a Direct turn", async () => {
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        providers: [baseProvider],
      });

      const turn = await prepareChatTurn(
        {
          ...baseInput,
          request: { providerId: baseProvider.id, modelId: "gpt-4", seed: 99 },
        },
        queries,
      );

      expect(turn.stream.seed).toBe(99);
      expect(turn.resolved.seed).toBe(99);
    });

    describe("Reasoning controls", () => {
      const thinkingProvider = makeProviderRow({
        ...baseProvider,
        modelIds: [
          {
            id: "gpt-4",
            passthroughFileTypes: [],
            reasoning: {
              thinking: { on: { think: true }, off: { think: false } },
            },
          },
        ],
      });
      const thinkingOff = { reasoningThinking: false };

      it("sends the Agent's choice on an Agent turn, never the request's", async () => {
        const agent = { ...baseAgent, reasoningThinking: true };
        const queries = createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          agents: [agent],
          providers: [thinkingProvider],
        });

        const turn = await prepareChatTurn(
          { ...baseInput, request: { agentId: agent.id, ...thinkingOff } },
          queries,
        );

        expect(turn.stream.providerOptions).toEqual({ Test: { think: true } });
        expect(turn.resolved.reasoningThinking).toBeUndefined();
      });

      it("sends and persists the request's own choice on a Direct turn", async () => {
        const queries = createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          providers: [thinkingProvider],
        });

        const turn = await prepareChatTurn(
          {
            ...baseInput,
            request: { providerId: "p1", modelId: "gpt-4", ...thinkingOff },
          },
          queries,
        );

        expect(turn.stream.providerOptions).toEqual({ Test: { think: false } });
        expect(turn.resolved.reasoningThinking).toBe(false);
      });
    });

    it("takes maxSteps from the request on a Direct turn", async () => {
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        providers: [baseProvider],
      });

      const turn = await prepareChatTurn(
        {
          ...baseInput,
          request: {
            providerId: baseProvider.id,
            modelId: "gpt-4",
            maxSteps: 25,
          },
        },
        queries,
      );

      expect(turn.stream.maxSteps).toBe(25);
      expect(turn.resolved.maxSteps).toBe(25);
    });

    it("treats a cleared per-chat maxSteps as unset on a Direct turn", async () => {
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        providers: [baseProvider],
      });

      const turn = await prepareChatTurn(
        {
          ...baseInput,
          request: {
            providerId: baseProvider.id,
            modelId: "gpt-4",
            maxSteps: null,
          },
        },
        queries,
      );

      expect(turn.stream.maxSteps).toBe(DEFAULT_DIRECT_MAX_STEPS);
      expect(turn.resolved.maxSteps).toBeUndefined();
    });

    it("sends the Agent's own maxSteps, not the request's, on an Agent turn", async () => {
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [baseAgent],
        providers: [baseProvider],
      });

      const turn = await prepareChatTurn(
        {
          ...baseInput,
          request: { agentId: baseAgent.id, maxSteps: 25 },
        },
        queries,
      );

      expect(turn.stream.maxSteps).toBe(3);
      expect(turn.resolved.maxSteps).toBeUndefined();
    });

    it("streams the model's declared maxOutputTokens", async () => {
      const cappedProvider = {
        ...baseProvider,
        modelIds: [
          { id: "gpt-4", passthroughFileTypes: [], maxOutputTokens: 64000 },
        ],
      };
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [baseAgent],
        providers: [cappedProvider],
      });

      const turn = await prepareChatTurn(
        { ...baseInput, request: { agentId: baseAgent.id } },
        queries,
      );

      expect(turn.stream.maxOutputTokens).toBe(64000);
    });

    it("leaves maxOutputTokens undefined when the model declares none", async () => {
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        providers: [baseProvider],
      });

      const turn = await prepareChatTurn(
        {
          ...baseInput,
          request: { providerId: baseProvider.id, modelId: "gpt-4" },
        },
        queries,
      );

      expect(turn.stream.maxOutputTokens).toBeUndefined();
    });

    it("takes maxOutputTokens from the entry an alias reference resolves to", async () => {
      const aliasProvider = {
        ...baseProvider,
        modelIds: [
          {
            id: "gpt-4",
            alias: "flagship",
            passthroughFileTypes: [],
            maxOutputTokens: 32000,
          },
        ],
      };
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [{ ...baseAgent, modelId: "alias:flagship" }],
        providers: [aliasProvider],
      });

      const turn = await prepareChatTurn(
        { ...baseInput, request: { agentId: baseAgent.id } },
        queries,
      );

      expect(turn.stream.maxOutputTokens).toBe(32000);
    });

    describe("initialOccupancy", () => {
      it("is absent on a Chat's first turn (no prior assistant message)", async () => {
        const queries = createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          providers: [baseProvider],
        });

        const turn = await prepareChatTurn(
          {
            ...baseInput,
            request: { providerId: baseProvider.id, modelId: "gpt-4" },
          },
          queries,
        );

        expect(turn.stream).not.toHaveProperty("initialOccupancy");
        expect(turn.stream).not.toHaveProperty("priorOccupancyReadings");
      });

      it("sums the last assistant message's input and output tokens", async () => {
        const queries = createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          providers: [baseProvider],
        });

        const turn = await prepareChatTurn(
          {
            ...baseInput,
            messages: [
              {
                id: "m1",
                role: "user",
                parts: [{ type: "text", text: "hi" }],
              },
              {
                id: "m2",
                role: "assistant",
                parts: [{ type: "text", text: "hello" }],
                metadata: {
                  contextOccupancy: { inputTokens: 1000, outputTokens: 200 },
                },
              },
            ] as PlatypusUIMessage[],
            request: { providerId: baseProvider.id, modelId: "gpt-4" },
          },
          queries,
        );

        expect(turn.stream.initialOccupancy).toBe(1200);
      });

      it("reads the LAST assistant message's reading, not an earlier one", async () => {
        const queries = createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          providers: [baseProvider],
        });

        const turn = await prepareChatTurn(
          {
            ...baseInput,
            messages: [
              {
                id: "m1",
                role: "assistant",
                parts: [{ type: "text", text: "first" }],
                metadata: {
                  contextOccupancy: { inputTokens: 100, outputTokens: 10 },
                },
              },
              {
                id: "m2",
                role: "assistant",
                parts: [{ type: "text", text: "second" }],
                metadata: {
                  contextOccupancy: { inputTokens: 5000, outputTokens: 50 },
                },
              },
            ] as PlatypusUIMessage[],
            request: { providerId: baseProvider.id, modelId: "gpt-4" },
          },
          queries,
        );

        expect(turn.stream.initialOccupancy).toBe(5050);
      });

      it("records every reading on the Active path for the sticky gate", async () => {
        const queries = createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          providers: [baseProvider],
        });

        const turn = await prepareChatTurn(
          {
            ...baseInput,
            messages: [
              {
                id: "m1",
                role: "assistant",
                parts: [{ type: "text", text: "first" }],
                metadata: {
                  contextOccupancy: { inputTokens: 900, outputTokens: 20 },
                },
              },
              {
                id: "m2",
                role: "assistant",
                parts: [{ type: "text", text: "second" }],
                metadata: {
                  contextOccupancy: { inputTokens: 600, outputTokens: 20 },
                },
              },
            ] as PlatypusUIMessage[],
            request: { providerId: baseProvider.id, modelId: "gpt-4" },
          },
          queries,
        );

        expect(turn.stream.priorOccupancyReadings).toEqual([
          { inputTokens: 900, outputTokens: 20 },
          { inputTokens: 600, outputTokens: 20 },
        ]);
        expect(turn.stream.initialOccupancy).toBe(620);
      });

      it("treats a null (erased, stale) reading as unknown, same as absent", async () => {
        const queries = createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          providers: [baseProvider],
        });

        const turn = await prepareChatTurn(
          {
            ...baseInput,
            messages: [
              {
                id: "m1",
                role: "assistant",
                parts: [{ type: "text", text: "stale" }],
                metadata: {
                  contextOccupancy: { inputTokens: 100, outputTokens: 10 },
                },
              },
              {
                id: "m2",
                role: "assistant",
                parts: [{ type: "text", text: "erased" }],
                metadata: { contextOccupancy: null },
              },
            ] as PlatypusUIMessage[],
            request: { providerId: baseProvider.id, modelId: "gpt-4" },
          },
          queries,
        );

        expect(turn.stream).not.toHaveProperty("initialOccupancy");
      });
    });

    describe("Transcript summary read", () => {
      const fourTurns = (): PlatypusUIMessage[] => [
        { id: "u1", role: "user", parts: [{ type: "text", text: "u1" }] },
        { id: "a1", role: "assistant", parts: [{ type: "text", text: "a1" }] },
        { id: "u2", role: "user", parts: [{ type: "text", text: "u2" }] },
        { id: "a2", role: "assistant", parts: [{ type: "text", text: "a2" }] },
        { id: "u3", role: "user", parts: [{ type: "text", text: "u3" }] },
        { id: "a3", role: "assistant", parts: [{ type: "text", text: "a3" }] },
      ];

      const summary = {
        id: "sum-1",
        chatId: "chat-1",
        anchorId: "a1",
        coveredIds: ["u1", "a1"],
        text: "Condensed earlier transcript.",
        stats: null,
        createdAt: new Date("2026-01-01T00:00:00Z"),
      };

      it("sends the summary as a leading text part of the first kept user message", async () => {
        const queries = createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          providers: [baseProvider],
        });

        const turn = await prepareChatTurn(
          {
            ...baseInput,
            messages: fourTurns(),
            request: { providerId: baseProvider.id, modelId: "gpt-4" },
            chatSummaries: [summary],
          },
          queries,
        );

        expect(turn.stream.messages.map((m) => m.id)).toEqual([
          "u2",
          "a2",
          "u3",
          "a3",
        ]);
        const first = turn.stream.messages[0];
        expect(first.role).toBe("user");
        const firstPart = first.parts[0];
        expect(firstPart.type).toBe("text");
        if (firstPart.type === "text") {
          expect(firstPart.text).toContain("Condensed earlier transcript.");
        }
        expect(turn.stream.messages).toHaveLength(4);
        expect(turn.stream.summaryId).toBe("sum-1");
      });

      it("sends the path untouched, and no summary id, when none is usable", async () => {
        const queries = createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          providers: [baseProvider],
        });

        const turn = await prepareChatTurn(
          {
            ...baseInput,
            messages: fourTurns(),
            request: { providerId: baseProvider.id, modelId: "gpt-4" },
            chatSummaries: [{ ...summary, coveredIds: ["not-live"] }],
          },
          queries,
        );

        expect(turn.stream.messages.map((m) => m.id)).toEqual([
          "u1",
          "a1",
          "u2",
          "a2",
          "u3",
          "a3",
        ]);
        expect(turn.stream).not.toHaveProperty("summaryId");
      });
    });

    it("Agent without an explicit maxSteps falls back to the default (15), not 1", async () => {
      const agentNoMaxSteps = { ...baseAgent, maxSteps: null };
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [agentNoMaxSteps],
        providers: [baseProvider],
      });

      const turn = await prepareChatTurn(
        { ...baseInput, request: { agentId: agentNoMaxSteps.id } },
        queries,
      );

      expect(turn.stream.maxSteps).toBe(15);
    });

    it("throws ValidationError when neither agentId nor providerId+modelId is supplied", async () => {
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
      });

      await expect(
        prepareChatTurn({ ...baseInput, request: {} }, queries),
      ).rejects.toBeInstanceOf(ValidationError);
    });

    it("throws NotFoundError when the Agent does not exist", async () => {
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
      });

      await expect(
        prepareChatTurn(
          {
            ...baseInput,
            request: { agentId: "agent-missing" },
          },
          queries,
        ),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("throws NotFoundError when the Provider does not exist", async () => {
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
      });

      await expect(
        prepareChatTurn(
          {
            ...baseInput,
            request: {
              providerId: "p-missing",
              modelId: "gpt-4",
            },
          },
          queries,
        ),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("throws ValidationError when the model id is not enabled on the Provider", async () => {
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        providers: [
          {
            ...baseProvider,
            modelIds: [{ id: "gpt-3.5", passthroughFileTypes: [] }],
          },
        ],
      });

      await expect(
        prepareChatTurn(
          {
            ...baseInput,
            request: {
              providerId: baseProvider.id,
              modelId: "gpt-4",
            },
          },
          queries,
        ),
      ).rejects.toBeInstanceOf(ValidationError);
    });

    describe("model aliases", () => {
      const aliasedProvider = {
        ...baseProvider,
        modelIds: [
          { id: "gpt-4", passthroughFileTypes: [], alias: "flagship" },
          { id: "gpt-3.5", passthroughFileTypes: [] },
        ],
      };

      it("runs a Chat turn against the model an alias reference points at", async () => {
        const queries = createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          providers: [aliasedProvider],
        });

        const turn = await prepareChatTurn(
          {
            ...baseInput,
            request: {
              providerId: aliasedProvider.id,
              modelId: "alias:flagship",
            },
          },
          queries,
        );

        expect(turn.stream.model).toMatchObject({ modelId: "gpt-4" });
      });

      it("persists the reference, not the resolution, so a repoint reaches the Chat", async () => {
        const queries = createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          providers: [aliasedProvider],
        });

        const turn = await prepareChatTurn(
          {
            ...baseInput,
            request: {
              providerId: aliasedProvider.id,
              modelId: "alias:flagship",
            },
          },
          queries,
        );

        expect(turn.resolved.modelId).toBe("alias:flagship");
      });

      it("resolves an Agent whose stored modelId is an alias reference", async () => {
        const queries = createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          agents: [{ ...baseAgent, modelId: "alias:flagship" }],
          providers: [aliasedProvider],
        });

        const turn = await prepareChatTurn(
          { ...baseInput, request: { agentId: baseAgent.id } },
          queries,
        );

        expect(turn.stream.model).toMatchObject({ modelId: "gpt-4" });
      });

      it("follows a repointed alias on the very next turn, with no edit to the Agent", async () => {
        const agent = { ...baseAgent, modelId: "alias:flagship" };
        const repointed = {
          ...baseProvider,
          modelIds: [
            { id: "gpt-4", passthroughFileTypes: [] },
            { id: "gpt-3.5", passthroughFileTypes: [], alias: "flagship" },
          ],
        };
        const queries = createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          agents: [agent],
          providers: [repointed],
        });

        const turn = await prepareChatTurn(
          { ...baseInput, request: { agentId: agent.id } },
          queries,
        );

        expect(turn.stream.model).toMatchObject({ modelId: "gpt-3.5" });
      });

      it("keeps resolving a bare id once its entry gains an alias — no migration", async () => {
        const queries = createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          agents: [{ ...baseAgent, modelId: "gpt-4" }],
          providers: [aliasedProvider],
        });

        const turn = await prepareChatTurn(
          { ...baseInput, request: { agentId: baseAgent.id } },
          queries,
        );

        expect(turn.stream.model).toMatchObject({ modelId: "gpt-4" });
      });

      it("fails the turn naming the alias and the Provider, with no fallback", async () => {
        const queries = createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          providers: [aliasedProvider],
        });

        await expect(
          prepareChatTurn(
            {
              ...baseInput,
              request: {
                providerId: aliasedProvider.id,
                modelId: "alias:ghost",
              },
            },
            queries,
          ),
        ).rejects.toThrow(
          new RegExp(`alias 'ghost'.*${aliasedProvider.id}`, "i"),
        );
      });

      it("uses the aliased model's own passthrough types", async () => {
        const queries = createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          providers: [
            {
              ...baseProvider,
              providerType: "OpenRouter" as const,
              modelIds: [
                {
                  id: "qwen-vl",
                  passthroughFileTypes: ["image/*"],
                  alias: "vision",
                },
              ],
            },
          ],
        });

        await expect(
          validateTurnAttachments(
            {
              messages: [
                {
                  id: "m1",
                  role: "user",
                  parts: [
                    {
                      type: "file",
                      mediaType: "image/png",
                      url: "storage://x.png",
                    },
                  ],
                },
              ],
              request: { providerId: baseProvider.id, modelId: "alias:vision" },
              orgId: "org-1",
              workspaceId: "ws-1",
              sessionId: "chat-1",
            },
            queries,
          ),
        ).resolves.toBeUndefined();
      });
    });

    it("throws NotFoundError when the Workspace does not exist", async () => {
      const queries = createInMemoryChatTurnQueries({});

      await expect(
        prepareChatTurn(
          {
            ...baseInput,
            request: {
              providerId: baseProvider.id,
              modelId: "gpt-4",
            },
          },
          queries,
        ),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    describe("search resolution", () => {
      const googleProvider = {
        ...baseProvider,
        providerType: "Google" as const,
        apiMode: "responses" as const,
      };
      const googleSearchTool = () =>
        mockCreateGoogleGenerativeAI.instance.tools.googleSearch;

      let seq = 0;
      const nextBackend = () => `searx-${(seq += 1)}`;

      const register = (
        executors: {
          web_search?: () => { query: string; results: [] };
          read_url?: () => { content: string; url: string };
        } = {},
        overrides: Partial<WebBackendContribution> = {},
      ): string => {
        // why: each case names its own backend, because a registration never expires
        const backend = nextBackend();
        registerWebBackend(
          composeWebBackend({
            contribution: {
              backend,
              name: "SearXNG",
              createExecutors: () => ({
                web_search: () => ({ query: "q", results: [] }),
                ...executors,
              }),
              ...overrides,
            },
            backend,
            pluginName: "@acme/searx",
            plugin: makePluginContext(),
          }),
        );
        return backend;
      };

      const turnFor = (
        provider: ProviderRow,
        search: boolean | undefined = true,
        runMode: "interactive" | "headless" = "interactive",
      ) =>
        prepareChatTurn(
          {
            ...baseInput,
            runMode,
            request: { providerId: provider.id, modelId: "gpt-4", search },
          },
          createInMemoryChatTurnQueries({
            workspaces: [baseWorkspace],
            providers: [provider],
          }),
        );

      it("serves the provider's native tool when no web backend is set", async () => {
        const turn = await turnFor(googleProvider);

        expect(turn.stream.tools).toHaveProperty("google_search");
        expect(turn.stream.tools).not.toHaveProperty("read_url");
      });

      it("hands the turn's abort signal to the web backend's factory", async () => {
        const createExecutors = vi.fn(() => ({
          web_search: () => ({ query: "q", results: [] }),
        }));
        registerWebBackend(
          composeWebBackend({
            contribution: {
              backend: "searx",
              name: "SearXNG",
              createExecutors,
            },
            backend: "searx",
            pluginName: "@acme/searx",
            plugin: makePluginContext(),
          }),
        );
        const turnAbort = new AbortController();
        turnAbort.abort();

        const turn = await prepareChatTurn(
          {
            ...baseInput,
            signal: turnAbort.signal,
            request: {
              providerId: googleProvider.id,
              modelId: "gpt-4",
              search: true,
            },
          },
          createInMemoryChatTurnQueries({
            workspaces: [baseWorkspace],
            providers: [{ ...googleProvider, searchSource: "searx" }],
          }),
        );

        expect(createExecutors).not.toHaveBeenCalled();
        expect(turn.stream.tools).not.toHaveProperty("web_search");
        expect(turn.searchUnavailable).toBe(false);
      });

      it("serves the web backend instead of native search when one is set", async () => {
        const backend = register({
          read_url: () => ({ content: "", url: "" }),
        });

        const turn = await turnFor({
          ...googleProvider,
          searchSource: backend,
        });

        expect(turn.stream.tools).toHaveProperty("web_search");
        expect(turn.stream.tools).toHaveProperty("read_url");
        expect(turn.stream.tools).not.toHaveProperty("google_search");
        expect(googleSearchTool()).not.toHaveBeenCalled();
      });

      it("gives a Direct turn serving a backend search tool room to answer from it", async () => {
        const backend = register({
          read_url: () => ({ content: "", url: "" }),
        });

        const turn = await turnFor({
          ...googleProvider,
          searchSource: backend,
        });

        expect(turn.stream.tools).toHaveProperty("web_search");
        expect(turn.stream.maxSteps).toBe(DEFAULT_DIRECT_MAX_STEPS);
        expect(turn.stream.maxSteps).toBeGreaterThan(1);
      });

      it("serves search only, when the backend contributes no read_url", async () => {
        const backend = register();

        const turn = await turnFor({
          ...googleProvider,
          searchSource: backend,
        });

        expect(turn.stream.tools).toHaveProperty("web_search");
        expect(turn.stream.tools).not.toHaveProperty("read_url");
      });

      it("serves no search tools, and warns, when the stored backend is no longer registered", async () => {
        const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
        const backend = nextBackend();

        const turn = await turnFor({
          ...googleProvider,
          searchSource: backend,
        });

        expect(turn.stream.tools).not.toHaveProperty("web_search");
        expect(turn.stream.tools).not.toHaveProperty("read_url");
        expect(turn.stream.tools).not.toHaveProperty("google_search");
        expect(googleSearchTool()).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith(
          expect.objectContaining({
            orgId: "org-1",
            workspaceId: "ws-1",
            providerId: googleProvider.id,
            searchSource: backend,
          }),
          expect.stringContaining("unregistered web backend"),
        );
        warn.mockRestore();
      });

      it("gives an OpenAI-compatible chat endpoint search it can honour, not the dead native tool", async () => {
        const backend = register();

        const turn = await turnFor({ ...baseProvider, searchSource: backend });

        expect(turn.stream.tools).toHaveProperty("web_search");
        expect(
          mockCreateOpenAI.instance.tools.webSearch,
        ).not.toHaveBeenCalled();
      });

      it("serves nothing when the request did not ask for search", async () => {
        const backend = register({
          read_url: () => ({ content: "", url: "" }),
        });

        const turn = await turnFor(
          { ...googleProvider, searchSource: backend },
          false,
        );

        expect(turn.stream.tools).not.toHaveProperty("web_search");
        expect(turn.stream.tools).not.toHaveProperty("read_url");
      });

      it("closes what a backend registered, once, through the dispose the turn returns", async () => {
        const close = vi.fn().mockResolvedValue(undefined);
        const backend = nextBackend();
        registerWebBackend(
          composeWebBackend({
            contribution: {
              backend,
              name: "SearXNG",
              createExecutors: (ctx) => {
                ctx.registerCloser(close);
                return { web_search: () => ({ query: "q", results: [] }) };
              },
            },
            backend,
            pluginName: "@acme/searx",
            plugin: makePluginContext(),
          }),
        );

        const turn = await turnFor({
          ...googleProvider,
          searchSource: backend,
        });
        expect(turn.stream.tools).toHaveProperty("web_search");
        expect(close).not.toHaveBeenCalled();

        await turn.dispose();
        expect(close).toHaveBeenCalledTimes(1);

        await turn.dispose();
        expect(close).toHaveBeenCalledTimes(1);
      });

      it("serves a backend on a trigger-initiated run, not only an interactive one", async () => {
        const backend = register({
          read_url: () => ({ content: "", url: "" }),
        });

        const turn = await turnFor(
          { ...googleProvider, searchSource: backend },
          true,
          "headless",
        );

        expect(turn.stream.tools).toHaveProperty("web_search");
        expect(turn.stream.tools).toHaveProperty("read_url");
        expect(googleSearchTool()).not.toHaveBeenCalled();
      });

      describe("reporting a turn that served no search", () => {
        const providerFor = (backend: string) => ({
          ...googleProvider,
          searchSource: backend,
        });

        beforeEach(() => {
          vi.spyOn(logger, "warn").mockImplementation(() => {});
        });
        afterEach(() => {
          vi.restoreAllMocks();
        });

        it("flags a stored backend id that is no longer registered", async () => {
          const turn = await turnFor(providerFor(nextBackend()));

          expect(turn.searchUnavailable).toBe(true);
        });

        it("flags a backend whose createExecutors throws", async () => {
          const backend = register(
            {},
            {
              createExecutors: () => {
                throw new Error("no credentials configured");
              },
            },
          );

          const turn = await turnFor(providerFor(backend));

          expect(turn.stream.tools).not.toHaveProperty("web_search");
          expect(turn.searchUnavailable).toBe(true);
        });

        it("names the Provider row on the warn from a factory that threw", async () => {
          const warn = vi.mocked(logger.warn);
          const backend = register(
            {},
            {
              createExecutors: () => {
                throw new Error("no credentials configured");
              },
            },
          );
          const provider = providerFor(backend);

          await turnFor(provider);

          expect(warn).toHaveBeenCalledWith(
            expect.objectContaining({
              providerId: provider.id,
              orgId: "org-1",
              workspaceId: "ws-1",
            }),
            expect.stringContaining("createExecutors threw"),
          );
        });

        it("names the Provider row on the warn from a missing web_search executor", async () => {
          const warn = vi.mocked(logger.warn);
          const backend = register(
            {},
            {
              createExecutors: () =>
                ({}) as unknown as ReturnType<
                  WebBackendContribution["createExecutors"]
                >,
            },
          );
          const provider = providerFor(backend);

          await turnFor(provider);

          expect(warn).toHaveBeenCalledWith(
            expect.objectContaining({
              providerId: provider.id,
              orgId: "org-1",
              workspaceId: "ws-1",
            }),
            expect.stringContaining("no web_search executor"),
          );
        });

        it("flags a backend whose createExecutors outruns its timeout", async () => {
          const backend = register(
            {},
            {
              timeoutMs: 20,
              createExecutors: () => new Promise(() => {}),
            },
          );

          const turn = await turnFor(providerFor(backend));

          expect(turn.stream.tools).not.toHaveProperty("web_search");
          expect(turn.searchUnavailable).toBe(true);
        });

        it("flags a backend that returns no web_search executor", async () => {
          const backend = register(
            {},
            {
              createExecutors: () =>
                ({}) as unknown as ReturnType<
                  WebBackendContribution["createExecutors"]
                >,
            },
          );

          const turn = await turnFor(providerFor(backend));

          expect(turn.stream.tools).not.toHaveProperty("web_search");
          expect(turn.searchUnavailable).toBe(true);
        });

        it("says nothing when the backend served its tools", async () => {
          const backend = register({
            read_url: () => ({ content: "", url: "" }),
          });

          const turn = await turnFor(providerFor(backend));

          expect(turn.searchUnavailable).toBe(false);
        });

        it("says nothing when the Provider's own native tool served the turn", async () => {
          const turn = await turnFor(googleProvider);

          expect(turn.stream.tools).toHaveProperty("google_search");
          expect(turn.searchUnavailable).toBe(false);
        });

        it("says nothing when the request never asked for search, stale id or not", async () => {
          const turn = await turnFor(providerFor(nextBackend()), false);

          expect(turn.searchUnavailable).toBe(false);
        });

        it("says nothing when the Provider's searchSource resolves to no search", async () => {
          const turn = await turnFor(baseProvider);

          expect(turn.stream.tools).not.toHaveProperty("web_search");
          expect(turn.searchUnavailable).toBe(false);
        });

        it("changes neither the system prompt nor the tool set the model sees", async () => {
          const unavailable = await turnFor(providerFor(nextBackend()));
          const neverAsked = await turnFor(googleProvider, false);

          expect(unavailable.searchUnavailable).toBe(true);
          expect(unavailable.stream.system).toBe(neverAsked.stream.system);
          expect(Object.keys(unavailable.stream.tools)).toEqual(
            Object.keys(neverAsked.stream.tools),
          );
          expect(unavailable.stream.tools).not.toHaveProperty("web_search");
          expect(unavailable.stream.tools).not.toHaveProperty("read_url");
        });
      });
    });

    describe("document attachments", () => {
      const pdfMessages = (
        filename = "report.pdf",
        lines = ["Revenue is up"],
      ) =>
        [
          {
            id: "m1",
            role: "user",
            parts: [
              {
                type: "file",
                mediaType: "application/pdf",
                filename,
                url: `data:application/pdf;base64,${buildTestPdf(lines).toString("base64")}`,
              },
            ],
          },
        ] as unknown as PlatypusUIMessage[];

      const textFileMessages = (content: string) =>
        [
          {
            id: "m1",
            role: "user",
            parts: [
              {
                type: "file",
                mediaType: "text/plain",
                filename: "notes.txt",
                url: `data:text/plain;base64,${Buffer.from(content, "utf8").toString("base64")}`,
              },
            ],
          },
        ] as unknown as PlatypusUIMessage[];

      const turnWithProvider = async (
        provider: ProviderRow,
        messages: PlatypusUIMessage[],
      ) =>
        prepareChatTurn(
          {
            ...baseInput,
            origin: undefined,
            messages,
            request: { providerId: provider.id, modelId: "gpt-4" },
          },
          createInMemoryChatTurnQueries({
            workspaces: [baseWorkspace],
            providers: [provider],
          }),
        );

      const providerWithCap = (maxExtractedTextChars: number): ProviderRow => ({
        ...baseProvider,
        modelIds: [
          { id: "gpt-4", passthroughFileTypes: [], maxExtractedTextChars },
        ],
      });

      it("sends a non-native PDF to the model as annotated extracted text", async () => {
        const turn = await turnWithProvider(baseProvider, pdfMessages());
        const parts = (turn.stream.messages[0] as { parts: unknown[] }).parts;
        const part = parts[0] as { type: string; text: string };
        expect(part.type).toBe("text");
        expect(part.text).toContain("[extracted text from report.pdf]");
        expect(part.text).toContain("Revenue is up");
      });

      it("leaves a PDF the model accepts natively byte-for-byte unchanged", async () => {
        const messages = pdfMessages();
        const nativeProvider = {
          ...baseProvider,
          modelIds: [
            { id: "gpt-4", passthroughFileTypes: ["application/pdf"] },
          ],
        };
        const turn = await turnWithProvider(nativeProvider, messages);
        const parts = (turn.stream.messages[0] as { parts: unknown[] }).parts;
        expect(parts[0]).toEqual(
          (messages[0] as unknown as { parts: unknown[] }).parts[0],
        );
      });

      it("honours the model's maxExtractedTextChars cap", async () => {
        const turn = await turnWithProvider(
          providerWithCap(120),
          pdfMessages(
            "long.pdf",
            Array.from({ length: 10 }, () => "many words here"),
          ),
        );
        const parts = (turn.stream.messages[0] as { parts: unknown[] }).parts;
        const part = parts[0] as { type: string; text: string };
        expect(part.text.length).toBeLessThanOrEqual(120);
        expect(part.text).toMatch(
          /\[extracted text truncated: first \d+ of \d+ characters\]/,
        );
      });

      it("honours the model's maxExtractedTextChars cap for an inlined text file", async () => {
        const turn = await turnWithProvider(
          providerWithCap(100),
          textFileMessages("abcdefghij".repeat(20)),
        );
        const parts = (turn.stream.messages[0] as { parts: unknown[] }).parts;
        const part = parts[0] as { type: string; text: string };
        expect(part.text.length).toBeLessThanOrEqual(100);
        expect(part.text).toContain("[file: notes.txt]");
        expect(part.text).toMatch(
          /\[file truncated: first \d+ of 200 characters\]/,
        );
      });

      it("names the cut file and both counts on the turn that produced the reply", async () => {
        const turn = await turnWithProvider(
          providerWithCap(100),
          textFileMessages("abcdefghij".repeat(20)),
        );
        const parts = (turn.stream.messages[0] as { parts: unknown[] }).parts;
        const part = parts[0] as { text: string };
        const kept = Number(/first (\d+) of/.exec(part.text)?.[1]);

        expect(turn.cappedFileParts).toEqual([
          { label: "notes.txt", includedChars: kept, totalChars: 200 },
        ]);
      });

      it("records no cut when the model's cap fits the same file", async () => {
        const turn = await turnWithProvider(
          providerWithCap(300),
          textFileMessages("abcdefghij".repeat(20)),
        );

        expect(turn.cappedFileParts).toBeUndefined();
      });

      it("records no cut for a file the model ingests natively", async () => {
        const nativeProvider = {
          ...baseProvider,
          modelIds: [
            {
              id: "gpt-4",
              passthroughFileTypes: ["application/pdf"],
              maxExtractedTextChars: 5,
            },
          ],
        };
        const turn = await turnWithProvider(nativeProvider, pdfMessages());

        expect(turn.cappedFileParts).toBeUndefined();
      });
    });
  });

  describe("Static tool-set resolution", () => {
    it("costs a throwing tool set its own tools, not the turn, and never falls back to MCP", async () => {
      const toolSetId = "test.throwing-factory";
      registerToolSet(
        toolSetId,
        composeToolSet({
          id: toolSetId,
          pluginName: "test-plugin",
          isCore: true,
          contribution: {
            name: "Throwing test Tool set",
            category: "Test",
            description: "Test tools",
            tools: vi
              .fn()
              .mockRejectedValue(new Error("tool-set factory failed")),
          },
          plugin: makePluginContext(),
        }),
      );

      const workingId = "test.working-set";
      registerToolSet(
        workingId,
        composeToolSet({
          id: workingId,
          pluginName: "test-plugin",
          isCore: true,
          contribution: {
            name: "Working test Tool set",
            category: "Test",
            description: "Test tools",
            tools: { stillHere: { description: "x" } as never },
          },
          plugin: makePluginContext(),
        }),
      );

      const agentWithToolSets = {
        ...baseAgent,
        toolSetIds: [toolSetId, workingId],
      };
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [agentWithToolSets],
        providers: [baseProvider],
      });
      const getMcp = vi.spyOn(queries, "getMcp");

      const turn = await prepareChatTurn(
        { ...baseInput, request: { agentId: agentWithToolSets.id } },
        queries,
      );

      expect(turn.stream.tools).toHaveProperty("stillHere");
      expect(getMcp).not.toHaveBeenCalled();
      expect(turn.unloadedToolSets).toEqual([
        expect.objectContaining({ toolSetId, reason: "factory_failed" }),
      ]);
    });

    it("stops waiting on a Tool set factory that never settles once the run is aborted", async () => {
      const toolSetId = "test.never-settling-factory";
      registerToolSet(
        toolSetId,
        composeToolSet({
          id: toolSetId,
          pluginName: "test-plugin",
          isCore: true,
          contribution: {
            name: "Hung test Tool set",
            category: "Test",
            description: "Test tools",
            tools: () => new Promise<never>(() => {}),
          },
          plugin: makePluginContext(),
        }),
      );
      const agent = { ...baseAgent, toolSetIds: [toolSetId] };
      const run = new AbortController();
      run.abort(new Error("cancelled"));

      const turn = await prepareChatTurn(
        {
          ...baseInput,
          request: { agentId: agent.id },
          signal: run.signal,
        },
        createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          agents: [agent],
          providers: [baseProvider],
        }),
      );

      expect(Object.keys(turn.stream.tools)).not.toContain(toolSetId);
    });

    let offerSearch = true;
    const registerMemoryToolSet = () => {
      offerSearch = true;
      if (hasToolSet("memory")) return;
      const stub = { description: "x" } as never;
      registerToolSet(
        "memory",
        composeToolSet({
          id: "memory",
          pluginName: "test-plugin",
          isCore: true,
          contribution: {
            name: "Memory",
            category: "Memory",
            description: "Test tools",
            tools: (): Record<string, never> =>
              offerSearch
                ? { memorySearch: stub, memoryGet: stub }
                : { memoryGet: stub },
          },
          plugin: makePluginContext(),
        }),
      );
    };

    it("names memorySearch in the prompt only when the turn offers it", async () => {
      registerMemoryToolSet();
      const agent = { ...baseAgent, toolSetIds: ["memory"] };
      const turn = () =>
        prepareChatTurn(
          { ...baseInput, request: { agentId: agent.id } },
          createInMemoryChatTurnQueries({
            workspaces: [baseWorkspace],
            agents: [agent],
            providers: [baseProvider],
          }),
        );

      const withSearch = await turn();
      expect(withSearch.stream.system).toContain(
        "memorySearch and memoryGet tools",
      );

      offerSearch = false;
      const withoutSearch = await turn();
      expect(withoutSearch.stream.tools).not.toHaveProperty("memorySearch");
      expect(withoutSearch.stream.system).toContain("the memoryGet tool");
      expect(withoutSearch.stream.system).not.toContain("memorySearch");
    });

    describe("memoryTools", () => {
      const memoryTurn = (input: {
        includeMemories?: boolean;
        memoryTools?: boolean;
      }) => {
        registerMemoryToolSet();
        const agent = { ...baseAgent, toolSetIds: ["memory"] };
        return prepareChatTurn(
          { ...baseInput, request: { agentId: agent.id }, ...input },
          createInMemoryChatTurnQueries({
            workspaces: [baseWorkspace],
            agents: [agent],
            providers: [baseProvider],
          }),
        );
      };

      it("off withholds memorySearch and memoryGet, and the prompt offers neither", async () => {
        const turn = await memoryTurn({
          includeMemories: false,
          memoryTools: false,
        });

        expect(turn.stream.tools).not.toHaveProperty("memorySearch");
        expect(turn.stream.tools).not.toHaveProperty("memoryGet");
        expect(turn.stream.system).not.toContain("memorySearch");
        expect(turn.stream.system).not.toContain("memoryGet");
        await turn.dispose();
      });

      it("on serves the Memory tools", async () => {
        const turn = await memoryTurn({ memoryTools: true });

        expect(turn.stream.tools).toHaveProperty("memorySearch");
        expect(turn.stream.tools).toHaveProperty("memoryGet");
        await turn.dispose();
      });

      it("left alone, a run with Memories off (a Trigger) keeps the Memory tools", async () => {
        const turn = await memoryTurn({ includeMemories: false });

        expect(turn.stream.tools).toHaveProperty("memorySearch");
        expect(turn.stream.tools).toHaveProperty("memoryGet");
        await turn.dispose();
      });
    });
  });

  describe("fsDownload", () => {
    const stub = { description: "x" } as never;
    const downloadTurn = (input: { runMode?: "interactive" | "headless" }) => {
      if (!hasToolSet("test.sandbox-1608")) {
        registerToolSet(
          "test.sandbox-1608",
          composeToolSet({
            id: "test.sandbox-1608",
            pluginName: "test-plugin",
            isCore: true,
            contribution: {
              name: "Sandbox",
              category: "Sandbox",
              description: "Sandbox tools",
              tools: { fsDownload: stub, fsView: stub },
            },
            plugin: makePluginContext(),
          }),
        );
      }
      const agent = { ...baseAgent, toolSetIds: ["test.sandbox-1608"] };
      return prepareChatTurn(
        { ...baseInput, request: { agentId: agent.id }, ...input },
        createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          agents: [agent],
          providers: [baseProvider],
        }),
      );
    };

    it("is offered on an interactive Chat turn", async () => {
      const turn = await downloadTurn({ runMode: "interactive" });

      expect(turn.stream.tools).toHaveProperty("fsDownload");
      expect(turn.stream.tools).toHaveProperty("fsView");
      await turn.dispose();
    });

    it("is not offered on a Trigger run", async () => {
      const turn = await downloadTurn({ runMode: "headless" });

      expect(turn.stream.tools).not.toHaveProperty("fsDownload");
      expect(turn.stream.tools).toHaveProperty("fsView");
      await turn.dispose();
    });
  });

  describe("User timezone", () => {
    const originalTimezone = process.env.TIMEZONE;
    afterEach(() => {
      if (originalTimezone === undefined) delete process.env.TIMEZONE;
      else process.env.TIMEZONE = originalTimezone;
    });

    let probes = 0;
    const timezoneTurn = async (
      userTimezones: Record<string, string>,
      input: { runMode?: "interactive" | "headless" } = {},
    ) => {
      const toolSetId = `test.timezone-probe-${++probes}`;
      const factory = vi.fn((_ctx: ToolSetContext) => ({}));
      registerToolSet(
        toolSetId,
        composeToolSet({
          id: toolSetId,
          pluginName: "test-plugin",
          isCore: true,
          contribution: {
            name: "Probe",
            category: "Test",
            description: "Test tools",
            tools: factory,
          },
          plugin: makePluginContext(),
        }),
      );
      const agent = { ...baseAgent, toolSetIds: [toolSetId] };
      const turn = await prepareChatTurn(
        { ...baseInput, request: { agentId: agent.id }, ...input },
        createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          agents: [agent],
          providers: [baseProvider],
          userTimezones,
        }),
      );
      await turn.dispose();
      return {
        system: turn.stream.system,
        timezone: factory.mock.calls[0][0].timezone,
      };
    };

    it("hands Tool sets the profile timezone and states it in the prompt", async () => {
      process.env.TIMEZONE = "Europe/London";
      const turn = await timezoneTurn({ "user-1": "Australia/Melbourne" });

      expect(turn.timezone).toBe("Australia/Melbourne");
      expect(turn.system).toContain(
        'The current user\'s timezone is "Australia/Melbourne".',
      );
    });

    it("uses the Owner's profile timezone on a Trigger run", async () => {
      const turn = await timezoneTurn(
        { "user-1": "Australia/Melbourne" },
        { runMode: "headless" },
      );

      expect(turn.timezone).toBe("Australia/Melbourne");
      expect(turn.system).toContain('Their timezone is "Australia/Melbourne".');
    });

    it("falls back to the deployment TIMEZONE for Tool sets without telling the model a zone", async () => {
      process.env.TIMEZONE = "Europe/London";
      const turn = await timezoneTurn({});

      expect(turn.timezone).toBe("Europe/London");
      expect(turn.system).not.toContain("Europe/London");
      expect(turn.system).not.toMatch(/timezone/i);
    });

    it("falls back to UTC when neither is set", async () => {
      delete process.env.TIMEZONE;
      expect((await timezoneTurn({})).timezone).toBe("UTC");
    });
  });

  describe("A third-party Tool set against core's own turn tools", () => {
    const stub = (description: string) =>
      ({ description, execute: () => ({}) }) as never;

    const grant = (id: string, tools: Record<string, never>) => {
      registerToolSet(
        id,
        composeToolSet({
          id,
          pluginName: "acme",
          isCore: false,
          contribution: {
            name: "Acme",
            category: "Test",
            description: "Test tools",
            tools,
          },
          plugin: makePluginContext(),
        }),
      );
      return { ...baseAgent, toolSetIds: [id] };
    };

    it("keeps a Tool set's web_search and read_url alongside the Web-search backend's", async () => {
      registerWebBackend(
        composeWebBackend({
          contribution: {
            backend: "searx-664",
            name: "SearXNG",
            createExecutors: () => ({
              web_search: () => ({ query: "q", results: [] }),
              read_url: () => ({ content: "", url: "" }),
            }),
          },
          backend: "searx-664",
          pluginName: "@acme/searx",
          plugin: makePluginContext(),
        }),
      );
      const provider = { ...baseProvider, searchSource: "searx-664" };
      const agent = grant("acme.search-664", {
        web_search: stub("the plugin's own search"),
        read_url: stub("the plugin's own reader"),
      });

      const turn = await prepareChatTurn(
        {
          ...baseInput,
          request: { agentId: agent.id, search: true },
        },
        createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          agents: [agent],
          providers: [provider],
        }),
      );

      for (const name of [
        "web_search",
        "read_url",
        "acme__web_search",
        "acme__read_url",
      ]) {
        expect(turn.stream.tools).toHaveProperty(name);
      }
    });

    it("keeps a Tool set's delegate alongside core's on a turn with Sub-Agents", async () => {
      const agent = grant("acme.delegate-664", {
        delegate: stub("the plugin's own delegate"),
      });
      const subAgent = {
        ...baseAgent,
        id: "sub-664",
        name: "Research Agent",
        description: "A specialist.",
      };
      const parent = { ...agent, subAgentIds: [subAgent.id] };

      const turn = await prepareChatTurn(
        { ...baseInput, request: { agentId: parent.id } },
        createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          agents: [parent, subAgent],
          providers: [baseProvider],
        }),
      );

      expect(turn.stream.tools).toHaveProperty("delegate");
      expect(turn.stream.tools).toHaveProperty("acme__delegate");
    });

    it("keeps a Tool set's loadSkill alongside core's on a turn with Skills", async () => {
      const agent = grant("acme.skill-664", {
        loadSkill: stub("the plugin's own loader"),
      });
      const withSkill = { ...agent, skillIds: ["skill-664"] };

      const turn = await prepareChatTurn(
        { ...baseInput, request: { agentId: withSkill.id } },
        createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          agents: [withSkill],
          providers: [baseProvider],
          skills: [
            {
              id: "skill-664",
              workspaceId: "ws-1",
              name: "kanban-flow",
              description: "Manage kanban boards",
            },
          ],
        }),
      );

      expect(turn.stream.tools).toHaveProperty("loadSkill");
      expect(turn.stream.tools).toHaveProperty("acme__loadSkill");
    });
  });

  describe("MCP tool-set resolution", () => {
    const baseMcp = {
      id: "mcp-1",
      organizationId: null as string | null,
      workspaceId: null as string | null,
      name: "Test MCP",
      slug: "test_mcp",
      url: "https://mcp.example.com",
      headers: null,
      authType: "None" as const,
      bearerToken: null,
      oauthAccessToken: null,
      oauthRefreshToken: null,
      oauthTokenExpiresAt: null,
      oauthScope: null,
      oauthRequestedScope: null,
      lastKnownToolListing: null,
      lastKnownToolListingFetchedAt: null,
      lastFetchFailedAt: null,
      oauthClientId: null,
      oauthClientSecret: null,
      oauthIssuer: null,
      oauthClientDynamicallyRegistered: false,
      oauthAuthorizationServer: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const agentWithMcp = { ...baseAgent, toolSetIds: ["mcp-1"] };

    it("resolves an org-scoped (Shared) MCP at Chat-turn time", async () => {
      mockCreateMCPClient.mockResolvedValueOnce({
        listTools: vi.fn().mockResolvedValue({ tools: [{ name: "mcpTool" }] }),
        toolsFromDefinitions: vi
          .fn()
          .mockReturnValue({ mcpTool: { description: "x" } }),
        close: vi.fn().mockResolvedValue(undefined),
      });

      const orgMcp = { ...baseMcp, organizationId: "org-1" };
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [agentWithMcp],
        providers: [baseProvider],
        mcps: [orgMcp],
        attachments: [
          {
            workspaceId: baseWorkspace.id,
            resourceType: "mcp",
            resourceId: orgMcp.id,
          },
        ],
      });

      const turn = await prepareChatTurn(
        { ...baseInput, request: { agentId: agentWithMcp.id } },
        queries,
      );

      expect(turn.stream.tools).toHaveProperty("test_mcp__mcpTool");
      await turn.dispose();
    });

    it("carries an MCP tool's declared read-only hint onto the plan", async () => {
      mockCreateMCPClient.mockResolvedValueOnce({
        listTools: vi.fn().mockResolvedValue({
          tools: [{ name: "readTool", annotations: { readOnlyHint: true } }],
        }),
        toolsFromDefinitions: vi
          .fn()
          .mockReturnValue({ readTool: { description: "reads only" } }),
        close: vi.fn().mockResolvedValue(undefined),
      });

      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [agentWithMcp],
        providers: [baseProvider],
        mcps: [{ ...baseMcp, workspaceId: baseWorkspace.id }],
      });

      const turn = await prepareChatTurn(
        { ...baseInput, request: { agentId: agentWithMcp.id } },
        queries,
      );

      expect(turn.stream.readOnlyToolNames?.has("test_mcp__readTool")).toBe(
        true,
      );
      await turn.dispose();
    });

    it("skips an org-scoped MCP that is not attached to the workspace", async () => {
      // why: no MCP client mocked; an unconsumed once-value survives clearAllMocks into the next test

      const orgMcp = { ...baseMcp, organizationId: "org-1" };
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [agentWithMcp],
        providers: [baseProvider],
        mcps: [orgMcp],
      });

      const turn = await prepareChatTurn(
        { ...baseInput, request: { agentId: agentWithMcp.id } },
        queries,
      );

      expect(turn.stream.tools).not.toHaveProperty("mcpTool");
      await turn.dispose();
    });

    it("fails soft when the MCP is unreachable — warns, adds no tools, does not throw", async () => {
      mockCreateMCPClient.mockRejectedValueOnce(
        new Error("ECONNREFUSED: connection refused"),
      );

      const orgMcp = { ...baseMcp, organizationId: "org-1" };
      const queries = createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [agentWithMcp],
        providers: [baseProvider],
        mcps: [orgMcp],
        attachments: [
          {
            workspaceId: baseWorkspace.id,
            resourceType: "mcp",
            resourceId: orgMcp.id,
          },
        ],
      });

      const turn = await prepareChatTurn(
        { ...baseInput, request: { agentId: agentWithMcp.id } },
        queries,
      );

      expect(turn.stream.tools).not.toHaveProperty("mcpTool");
      await turn.dispose();
    });
  });

  describe("Tool session disposal when Turn resolution fails", () => {
    const baseMcp = {
      id: "mcp-630",
      organizationId: null as string | null,
      workspaceId: "ws-1" as string | null,
      name: "Test MCP",
      slug: "test_mcp",
      url: "https://mcp.example.com",
      headers: null,
      authType: "None" as const,
      bearerToken: null,
      oauthAccessToken: null,
      oauthRefreshToken: null,
      oauthTokenExpiresAt: null,
      oauthScope: null,
      oauthRequestedScope: null,
      lastKnownToolListing: null,
      lastKnownToolListingFetchedAt: null,
      lastFetchFailedAt: null,
      oauthClientId: null,
      oauthClientSecret: null,
      oauthIssuer: null,
      oauthClientDynamicallyRegistered: false,
      oauthAuthorizationServer: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const agentWithMcp = {
      ...baseAgent,
      id: "agent-630",
      toolSetIds: [baseMcp.id],
    };

    const mcpClientWithClose = () => {
      const close = vi.fn().mockResolvedValue(undefined);
      mockCreateMCPClient.mockResolvedValueOnce({
        listTools: vi.fn().mockResolvedValue({ tools: [{ name: "mcpTool" }] }),
        toolsFromDefinitions: vi
          .fn()
          .mockReturnValue({ mcpTool: { description: "x" } }),
        close,
      });
      return close;
    };

    const queriesWith = (
      overrides: Partial<ChatTurnQueries>,
    ): ChatTurnQueries => ({
      ...createInMemoryChatTurnQueries({
        workspaces: [baseWorkspace],
        agents: [agentWithMcp],
        providers: [baseProvider],
        mcps: [baseMcp],
      }),
      ...overrides,
    });

    const turnWith = (queries: ChatTurnQueries) =>
      prepareChatTurn(
        {
          ...baseInput,
          request: { agentId: agentWithMcp.id },
          run: {
            runId: "chat-1",
            scope: workspaceScope(
              orgScope(
                {
                  principal: {
                    kind: "user",
                    userId: "user-1",
                    name: "Test User",
                  },
                },
                "org-1",
              ),
              "ws-1",
              true,
            ),
            setDelegateUsage: () => undefined,
          },
        },
        queries,
      );

    it("closes the session's MCP client when a concurrently-resolved lookup rejects", async () => {
      const close = mcpClientWithClose();
      const boom = new ValidationError("sandbox lookup failed");

      await expect(
        turnWith(
          queriesWith({ getSandboxEnvKeys: () => Promise.reject(boom) }),
        ),
      ).rejects.toBe(boom);

      expect(close).toHaveBeenCalledTimes(1);
    });

    it("closes it when a different member of the same group rejects", async () => {
      const close = mcpClientWithClose();
      const boom = new Error("user contexts unavailable");

      await expect(
        turnWith(queriesWith({ getUserContexts: () => Promise.reject(boom) })),
      ).rejects.toBe(boom);

      expect(close).toHaveBeenCalledTimes(1);
    });

    it("closes it when resolution fails after the group, on the way to the plan", async () => {
      const close = mcpClientWithClose();
      const boom = new Error("attachment store unreachable");
      mockInlineFileUrls.mockRejectedValueOnce(boom);

      await expect(turnWith(queriesWith({}))).rejects.toBe(boom);

      expect(close).toHaveBeenCalledTimes(1);
    });

    it("lets the original error through unchanged", async () => {
      mcpClientWithClose();
      const boom = new NotFoundError("provider row vanished mid-turn");

      const caught = await turnWith(
        queriesWith({ getSandboxEnvKeys: () => Promise.reject(boom) }),
      ).catch((e: unknown) => e);

      expect(caught).toBeInstanceOf(NotFoundError);
      expect((caught as Error).message).toBe("provider row vanished mid-turn");
    });

    it("runs a closer a Web-search backend registered", async () => {
      const close = vi.fn().mockResolvedValue(undefined);
      const backend = "searx-closer";
      registerWebBackend(
        composeWebBackend({
          contribution: {
            backend,
            name: "SearXNG",
            createExecutors: (ctx) => {
              ctx.registerCloser(close);
              return { web_search: () => ({ query: "q", results: [] }) };
            },
          },
          backend,
          pluginName: "@acme/searx",
          plugin: makePluginContext(),
        }),
      );
      const boom = new Error("sandbox lookup failed");

      await expect(
        prepareChatTurn(
          {
            ...baseInput,
            request: {
              providerId: baseProvider.id,
              modelId: "gpt-4",
              search: true,
            },
          },
          {
            ...createInMemoryChatTurnQueries({
              workspaces: [baseWorkspace],
              providers: [{ ...baseProvider, searchSource: backend }],
            }),
            getSandboxEnvKeys: () => Promise.reject(boom),
          },
        ),
      ).rejects.toBe(boom);

      expect(close).toHaveBeenCalledTimes(1);
    });

    it("still reports the original failure when there is no session to dispose", async () => {
      const boom = new Error("mcp lookup exploded");

      await expect(
        turnWith(queriesWith({ getMcp: () => Promise.reject(boom) })),
      ).rejects.toBe(boom);
    });
  });

  describe("resolveSearchMode", () => {
    const native = {
      providerType: "Anthropic" as const,
      apiMode: "responses" as const,
      searchSource: "native",
    };

    it("resolves to native when search is requested and searchSource is native", () => {
      expect(resolveSearchMode(true, native)).toEqual({ kind: "native" });
    });

    it("resolves to the backend named by searchSource", () => {
      expect(
        resolveSearchMode(true, { ...native, searchSource: "searx" }),
      ).toEqual({ kind: "backend", backend: "searx" });
    });

    it('resolves to none when searchSource is "none"', () => {
      expect(
        resolveSearchMode(true, { ...native, searchSource: "none" }),
      ).toEqual({ kind: "none" });
    });

    it("resolves to none when search is not requested, regardless of provider", () => {
      expect(resolveSearchMode(false, native)).toEqual({ kind: "none" });
      expect(resolveSearchMode(undefined, native)).toEqual({ kind: "none" });
      expect(
        resolveSearchMode(undefined, { ...native, searchSource: "searx" }),
      ).toEqual({ kind: "none" });
    });

    it("treats a row with no stored searchSource as no search", () => {
      expect(
        resolveSearchMode(true, {
          ...native,
          searchSource: undefined as unknown as string,
        }),
      ).toEqual({ kind: "none" });
    });

    it("treats an empty searchSource as no search, not a backend lookup", () => {
      expect(resolveSearchMode(true, { ...native, searchSource: "" })).toEqual({
        kind: "none",
      });
    });

    it("resolves a stale native selection on a provider with no native search to none", () => {
      const bedrock = {
        ...native,
        providerType: "Bedrock" as const,
      };
      expect(resolveSearchMode(true, bedrock)).toEqual({ kind: "none" });

      const vllm = {
        ...native,
        providerType: "OpenAI" as const,
        apiMode: "chat" as const,
      };
      expect(resolveSearchMode(true, vllm)).toEqual({ kind: "none" });
    });

    it("resolves to the backend on a provider with no native search too", () => {
      const bedrock = {
        ...native,
        providerType: "Bedrock" as const,
        searchSource: "searx",
      };
      expect(resolveSearchMode(true, bedrock)).toEqual({
        kind: "backend",
        backend: "searx",
      });

      const vllm = {
        ...native,
        providerType: "OpenAI" as const,
        apiMode: "chat" as const,
        searchSource: "searx",
      };
      expect(resolveSearchMode(true, vllm)).toEqual({
        kind: "backend",
        backend: "searx",
      });
    });
  });

  describe("normalizeToolResult", () => {
    it("converts Date fields to ISO-8601 strings", () => {
      const createdAt = new Date("2026-07-13T10:20:30.000Z");
      const result = normalizeToolResult({ id: "b1", createdAt }) as {
        id: string;
        createdAt: string;
      };
      expect(result.createdAt).toBe("2026-07-13T10:20:30.000Z");
      expect(result.id).toBe("b1");
    });

    it("leaves already-JSON-safe values structurally unchanged", () => {
      const value = { a: 1, b: "x", c: [true, null], d: { nested: 2 } };
      expect(normalizeToolResult(value)).toEqual(value);
    });

    it("passes a top-level undefined return through unchanged", () => {
      expect(normalizeToolResult(undefined)).toBeUndefined();
    });
  });

  describe("wrapToolsWithActivity", () => {
    const noop = () => {};

    const wrapSingle = (
      execute: unknown,
      onActivity: (event: ToolActivityEvent) => void = noop,
    ) => {
      const wrapped = wrapToolsWithActivity(
        {
          t: { execute } as unknown as Parameters<
            typeof wrapToolsWithActivity
          >[0]["t"],
        },
        onActivity,
      );
      return (wrapped.t as { execute: (a: unknown, o: unknown) => unknown })
        .execute;
    };

    it("passes a resolved result through untouched", async () => {
      const createdAt = new Date("2026-07-13T10:20:30.000Z");
      const execute = wrapSingle(() => Promise.resolve({ createdAt }));
      const result = (await execute({}, {})) as { createdAt: Date };
      expect(result.createdAt).toBe(createdAt);
    });

    it("passes a synchronous result through untouched", () => {
      const createdAt = new Date("2026-07-13T10:20:30.000Z");
      const execute = wrapSingle(() => ({ createdAt }));
      const result = execute({}, {}) as { createdAt: Date };
      expect(result.createdAt).toBe(createdAt);
    });

    it("leaves the async-iterable path intact (yields pass through untouched)", async () => {
      const date = new Date("2026-07-13T10:20:30.000Z");
      const execute = wrapSingle(async function* () {
        await Promise.resolve();
        yield { part: 1, date };
        yield { part: 2 };
      });
      const iterable = execute({}, {}) as AsyncIterable<{
        part: number;
        date?: Date;
      }>;
      const parts: Array<{ part: number; date?: Date }> = [];
      for await (const part of iterable) parts.push(part);
      expect(parts).toEqual([{ part: 1, date }, { part: 2 }]);
      expect(parts[0].date).toBeInstanceOf(Date);
    });

    it("brackets a resolved result with start and end activity events", async () => {
      const onActivity = vi.fn<(event: ToolActivityEvent) => void>();
      await wrapSingle(
        () => Promise.resolve({ createdAt: new Date() }),
        onActivity,
      )({}, {});
      expect(onActivity.mock.calls.map(([e]) => e.phase)).toEqual([
        "start",
        "end",
      ]);
      expect(onActivity.mock.calls[1][0].toolName).toBe("t");
    });

    it("emits the end event once an async-iterable tool is drained", async () => {
      const onActivity = vi.fn<(event: ToolActivityEvent) => void>();
      const iterable = wrapSingle(async function* () {
        await Promise.resolve();
        yield { part: 1 };
      }, onActivity)({}, {}) as AsyncIterable<unknown>;
      for await (const _ of iterable) void _;
      expect(onActivity.mock.calls.map(([e]) => e.phase)).toEqual([
        "start",
        "end",
      ]);
    });

    const wrapGenerator = (
      onActivity: (event: ToolActivityEvent) => void,
      execute: () => AsyncGenerator<unknown>,
    ) => wrapSingle(execute, onActivity)({}, {}) as AsyncGenerator<unknown>;

    it("emits neither start nor end for an async-iterable tool that is never iterated", async () => {
      const onActivity = vi.fn<(event: ToolActivityEvent) => void>();
      wrapGenerator(onActivity, async function* () {
        await Promise.resolve();
        yield { part: 1 };
      });
      await Promise.resolve();
      expect(onActivity).not.toHaveBeenCalled();
    });

    it("emits neither start nor end for an async-iterable tool returned before its first pull", async () => {
      const onActivity = vi.fn<(event: ToolActivityEvent) => void>();
      const iterator = wrapGenerator(onActivity, async function* () {
        await Promise.resolve();
        yield { part: 1 };
      });
      await iterator.return(undefined);
      expect(onActivity).not.toHaveBeenCalled();
    });

    it("pairs start and end once when an iterated async-iterable tool is returned early", async () => {
      const onActivity = vi.fn<(event: ToolActivityEvent) => void>();
      const iterator = wrapGenerator(onActivity, async function* () {
        await Promise.resolve();
        yield { part: 1 };
        yield { part: 2 };
      });
      await iterator.next();
      await iterator.return(undefined);
      expect(onActivity.mock.calls.map(([e]) => e.phase)).toEqual([
        "start",
        "end",
      ]);
    });

    it("pairs start and end once when an iterated async-iterable tool is thrown into", async () => {
      const onActivity = vi.fn<(event: ToolActivityEvent) => void>();
      const iterator = wrapGenerator(onActivity, async function* () {
        await Promise.resolve();
        yield { part: 1 };
        yield { part: 2 };
      });
      await iterator.next();
      await expect(iterator.throw(new Error("boom"))).rejects.toThrow("boom");
      expect(onActivity.mock.calls.map(([e]) => e.phase)).toEqual([
        "start",
        "end",
      ]);
    });

    it("measures an async-iterable tool's duration from its first pull", async () => {
      vi.useFakeTimers();
      try {
        const onActivity = vi.fn<(event: ToolActivityEvent) => void>();
        const iterator = wrapGenerator(onActivity, async function* () {
          await Promise.resolve();
          yield { part: 1 };
        });
        vi.advanceTimersByTime(5000);
        await iterator.next();
        vi.advanceTimersByTime(200);
        await iterator.next();
        const end = onActivity.mock.calls.find(([e]) => e.phase === "end");
        expect(end?.[0].durationMs).toBe(200);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

describe("validateTurnAttachments", () => {
  const queries = (
    provider: Pick<ProviderRow, "providerType" | "apiMode" | "modelIds"> = {
      ...baseProvider,
      modelIds: [{ id: "gpt-4", passthroughFileTypes: ["image/*"] }],
    },
  ) =>
    createInMemoryChatTurnQueries({
      workspaces: [baseWorkspace],
      providers: [{ ...baseProvider, ...provider }],
    });

  const fileMessage = (
    mediaType: string,
    filename: string,
    url = "storage://placeholder",
  ) =>
    ({
      id: "m1",
      role: "user",
      parts: [{ type: "file", mediaType, filename, url }],
    }) as unknown as PlatypusUIMessage;

  const dataUrl = (mediaType: string, content: Buffer) =>
    `data:${mediaType};base64,${content.toString("base64")}`;

  const request = { providerId: "p1", modelId: "gpt-4" };

  it("rejects a binary nothing can convert to text", async () => {
    await expect(
      validateTurnAttachments(
        {
          request,
          messages: [fileMessage("application/zip", "bundle.zip")],
          orgId: "org-1",
          workspaceId: "ws-1",
          sessionId: "chat-1",
        },
        queries(),
      ),
    ).rejects.toBeInstanceOf(FileValidationError);
  });

  it("allows a text-based PDF the chat-completions model can't ingest natively (extracted later)", async () => {
    await expect(
      validateTurnAttachments(
        {
          request,
          messages: [
            fileMessage(
              "application/pdf",
              "report.pdf",
              dataUrl("application/pdf", buildTestPdf(["Readable"])),
            ),
            fileMessage(
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
              "spec.docx",
            ),
          ],
          orgId: "org-1",
          workspaceId: "ws-1",
          sessionId: "chat-1",
        },
        queries(),
      ),
    ).resolves.toBeUndefined();
  });

  it("rejects a freshly uploaded PDF with no extractable text", async () => {
    await expect(
      validateTurnAttachments(
        {
          request,
          messages: [
            fileMessage(
              "application/pdf",
              "scan.pdf",
              dataUrl("application/pdf", buildTestPdf([])),
            ),
          ],
          orgId: "org-1",
          workspaceId: "ws-1",
          sessionId: "chat-1",
        },
        queries(),
      ),
    ).rejects.toBeInstanceOf(FileValidationError);
  });

  it("allows a text-like file (inlined later) and a native image", async () => {
    await expect(
      validateTurnAttachments(
        {
          request,
          messages: [
            fileMessage("application/octet-stream", "notes.md"),
            fileMessage("image/png", "a.png"),
          ],
          orgId: "org-1",
          workspaceId: "ws-1",
          sessionId: "chat-1",
        },
        queries(),
      ),
    ).resolves.toBeUndefined();
  });

  it.each([
    ["an empty declaration", [{ id: "gpt-4", passthroughFileTypes: [] }]],
  ])(
    "refuses an image for an Anthropic model with %s",
    async (_label, modelIds) => {
      await expect(
        validateTurnAttachments(
          {
            request,
            messages: [fileMessage("image/png", "a.png")],
            orgId: "org-1",
            workspaceId: "ws-1",
            sessionId: "chat-1",
          },
          queries({
            providerType: "Anthropic",
            apiMode: "responses",
            modelIds,
          }),
        ),
      ).rejects.toBeInstanceOf(FileValidationError);
    },
  );

  it("propagates a missing Agent instead of reporting the image unsupported", async () => {
    await expect(
      validateTurnAttachments(
        {
          request: { agentId: "missing" },
          messages: [fileMessage("image/png", "a.png")],
          orgId: "org-1",
          workspaceId: "ws-1",
          sessionId: "chat-1",
        },
        createInMemoryChatTurnQueries({ workspaces: [baseWorkspace] }),
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("propagates a deleted Provider instead of reporting the image unsupported", async () => {
    await expect(
      validateTurnAttachments(
        {
          request,
          messages: [fileMessage("image/png", "a.png")],
          orgId: "org-1",
          workspaceId: "ws-1",
          sessionId: "chat-1",
        },
        createInMemoryChatTurnQueries({
          workspaces: [baseWorkspace],
          providers: [],
        }),
      ),
    ).rejects.toThrow("Provider with id 'p1' not found");
  });

  it("propagates an unresolved model validation error", async () => {
    await expect(
      validateTurnAttachments(
        {
          request: { providerId: "p1", modelId: "missing-model" },
          messages: [fileMessage("image/png", "a.png")],
          orgId: "org-1",
          workspaceId: "ws-1",
          sessionId: "chat-1",
        },
        queries(),
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("still refuses a structurally unsupported attachment when resolution fails unexpectedly", async () => {
    const failing = {
      ...queries(),
      getProvider: vi.fn().mockRejectedValue(new Error("transient failure")),
    };
    await expect(
      validateTurnAttachments(
        {
          request,
          messages: [fileMessage("application/zip", "bundle.zip")],
          orgId: "org-1",
          workspaceId: "ws-1",
          sessionId: "chat-1",
        },
        failing,
      ),
    ).rejects.toBeInstanceOf(FileValidationError);
  });

  it("keeps allowing a text-like file when resolution fails unexpectedly", async () => {
    const failing = {
      ...queries(),
      getProvider: vi.fn().mockRejectedValue(new Error("transient failure")),
    };
    await expect(
      validateTurnAttachments(
        {
          request,
          messages: [fileMessage("application/octet-stream", "notes.md")],
          orgId: "org-1",
          workspaceId: "ws-1",
          sessionId: "chat-1",
        },
        failing,
      ),
    ).resolves.toBeUndefined();
  });

  it("is a no-op when the turn carries no file parts", async () => {
    await expect(
      validateTurnAttachments(
        {
          request,
          messages: [
            {
              id: "m1",
              role: "user",
              parts: [{ type: "text", text: "hi" }],
            } as unknown as PlatypusUIMessage,
          ],
          orgId: "org-1",
          workspaceId: "ws-1",
          sessionId: "chat-1",
        },
        queries(),
      ),
    ).resolves.toBeUndefined();
  });
});
