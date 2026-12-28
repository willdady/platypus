import { openProvider, type OpenedProvider } from "./provider.ts";
import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { db } from "../index.ts";
import {
  agent as agentTable,
  attachment as attachmentTable,
  context as contextTable,
  mcp as mcpTable,
  a2aEndpoint as a2aEndpointTable,
  organization as organizationTable,
  sandbox as sandboxTable,
  user as userTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import {
  deferCloserRegistrar,
  openSubAgentToolSession,
  openToolSession,
  type ToolSession,
  type ToolSessionQueries,
  type ToolSessionScope,
} from "../tools/tool-session.ts";
import { SANDBOX_TOOLSET_ID } from "../tools/index.ts";
import { addSkillTools } from "../tools/skill.ts";
import {
  FORGET_FACT_TOOL_NAME,
  LIST_DELEGATED_TASKS_TOOL_NAME,
  READ_DELEGATED_TASK_TOOL_NAME,
  READ_PAST_SESSION_TOOL_NAME,
  REMEMBER_FACT_TOOL_NAME,
  SEARCH_PAST_SESSIONS_TOOL_NAME,
} from "../tools/turn-tool-names.ts";
import { createPastSessionTools } from "../tools/memory-search.ts";
import { createDelegatedTaskTools } from "../tools/delegated-tasks.ts";
import { createMemoryFactTools } from "../tools/memory-facts.ts";
import type { MemorySearchCaller } from "./memory-search.ts";
import { rootPrincipalOf, type Principal } from "../scope.ts";
import {
  createDelegateTools,
  type DelegatedPromptContext,
  type SubAgentCatalogueEntry,
  type SubAgentFailure,
  type SubAgentToolLoad,
} from "../tools/sub-agent.ts";
import {
  renderSystemPrompt,
  type SystemPromptStableContext,
} from "../system-prompt.ts";
import {
  parseMemorySnapshot,
  renderMemorySnapshot,
  retrieveMemorySnapshot,
  type MemoryFact,
  type MemorySnapshot,
} from "./memory-retrieval.ts";
import {
  AGENT_REQUIRED_MESSAGE,
  nextTurnOccupancy,
  occupancyReadingsOf,
  providerHasNativeSearch,
  SEARCH_SOURCE_NATIVE,
  SEARCH_SOURCE_NONE,
} from "@platypus/schemas";
import type {
  ConcreteModelId,
  ContextOccupancyReading,
  CappedFilePart,
  Skill,
  UnloadedToolSet,
} from "@platypus/schemas";
import type { ProviderRow } from "./provider-write.ts";
import {
  getWebBackend,
  type WebBackendContext,
} from "../web-backends/index.ts";
import type { WithCoreRegistrar } from "../tools/closers.ts";
import type { Tool } from "ai";
import { logger } from "../logger.ts";
import { thinkingOffCallSettings } from "./reasoning.ts";
import { inlineFileUrls } from "../storage/utils.ts";
import {
  maxExtractedTextCharsForModel,
  passthroughFileTypesForModel,
} from "./model-capability.ts";
import {
  assertFilePartsSupported,
  messagesHaveFileParts,
  normalizeFileParts,
} from "./file-gate.ts";
import type { PlatypusUIMessage } from "../types.ts";
import { listScopedByIds, resolveScoped } from "./scoped-resource.ts";
import {
  beforeTurn,
  type AgentSessionSummaryRow,
} from "./agent-session-summary.ts";
import {
  wrapToolsWithActivity,
  type ToolActivityEvent,
} from "./tool-activity.ts";
import type {
  ParentRunContext,
  TurnRequest,
  FallbackTurn,
  ResolvedGeneration,
  TurnInput,
} from "../runs/types.ts";
import {
  resolveFallbackGeneration,
  resolveGenerationPlan,
  type FallbackAgentSource,
  type GenerationPlan,
  type GenerationSource,
} from "../runs/agent-plan.ts";
import type { RunPlan } from "../runs/run-plan.ts";
import { NotFoundError, ValidationError } from "../errors.ts";
import { env } from "../env.ts";

type AgentRow = typeof agentTable.$inferSelect;
type WorkspaceRow = typeof workspaceTable.$inferSelect;
type OrganizationRow = typeof organizationTable.$inferSelect;

export type TurnContext = {
  provider: ProviderRow;
  agent: AgentRow;
  modelReference: string;
  resolvedModelId: ConcreteModelId;
  resolvedProviderId: string;
  resolvedAgentId: string;
  plan: Omit<RunPlan, "system" | "tools">;
  guardrails: string | null;
  fallback?: GenerationPlan;
};

export type Turn = {
  stream: RunPlan & { messages: PlatypusUIMessage[] };
  resolved: ResolvedGeneration;
  resolvedModelId: ConcreteModelId;
  fallback?: FallbackTurn;
  summaryBackstop?: true;
  searchUnavailable?: boolean;
  // why: named on the reply so the User sees the model read only a prefix
  cappedFileParts?: CappedFilePart[];
  unloadedToolSets?: readonly UnloadedToolSet[];
  // why: a later steering message is filtered at the model's own capability, not the capability at send time
  passthroughFileTypes: string[];
  dispose: () => Promise<void>;
};

const initialOccupancyFrom = (
  readings: readonly (ContextOccupancyReading | null)[],
): number | undefined => nextTurnOccupancy(readings.at(-1));

export type PrepareTurnInput = TurnInput & {
  orgId: string;
  workspaceId: string;
  user: { id: string; name: string };
  sessionId: string;
  agentSessionSummaries?: AgentSessionSummaryRow[];
  origin?: string;
  frontendUrl: string;
  runMode: "interactive" | "headless";
  a2aClientName?: string;
  principal?: Principal;
  onActivity?: (event: ToolActivityEvent) => void;
  run?: ParentRunContext;
  signal?: AbortSignal;
  fallbackAllowed?: boolean;
  ownSession?: boolean;
  // why: attachment validation already read the Agent and Provider; reuse them instead of resolving twice
  resolvedContext?: TurnContext;
};

export type TurnQueries = ToolSessionQueries & {
  getWorkspace(id: string): Promise<WorkspaceRow | null>;
  getOrganization(id: string): Promise<OrganizationRow | null>;
  getAgent(
    id: string,
    orgId: string,
    workspaceId: string,
  ): Promise<AgentRow | null>;
  getProvider(
    id: string,
    orgId: string,
    workspaceId: string,
  ): Promise<ProviderRow | null>;
  getSkillsByIds(
    ids: string[],
    orgId: string,
    workspaceId: string,
  ): Promise<{
    skills: Array<Pick<Skill, "name" | "description">>;
    permittedSkillIds: string[];
  }>;
  getSubAgentsByIds(
    ids: string[],
    orgId: string,
    workspaceId: string,
  ): Promise<AgentRow[]>;
  getArchivedAgentIds(
    ids: string[],
    orgId: string,
    workspaceId: string,
  ): Promise<Set<string>>;
  getUserTimezone(userId: string): Promise<string | null>;
  getUserContexts(userId: string): Promise<{ global?: string }>;
  getMemorySnapshot(args: {
    agentId: string;
    workspaceId: string;
    excludeAgentSessionId?: string;
  }): Promise<MemorySnapshot>;
  getSandboxEnvKeys(workspaceId: string): Promise<string[]>;
  getA2aEndpointSearch(endpointId: string): Promise<boolean>;
};

export const drizzleTurnQueries: TurnQueries = {
  async getWorkspace(id) {
    const rows = await db
      .select()
      .from(workspaceTable)
      .where(eq(workspaceTable.id, id))
      .limit(1);
    return rows[0] ?? null;
  },

  async getOrganization(id) {
    const rows = await db
      .select()
      .from(organizationTable)
      .where(eq(organizationTable.id, id))
      .limit(1);
    return rows[0] ?? null;
  },

  async getAgent(id, orgId, workspaceId) {
    const found = await resolveScoped(db, "agent", id, {
      orgId,
      workspaceId,
    });
    return found?.row ?? null;
  },

  async getProvider(id, orgId, workspaceId) {
    const found = await resolveScoped(db, "provider", id, {
      orgId,
      workspaceId,
    });
    return found?.row ?? null;
  },

  async getSkillsByIds(ids, orgId, workspaceId) {
    const visible = await listScopedByIds(db, "skill", ids, {
      orgId,
      workspaceId,
    });

    const permittedSkillIds = visible.map(({ row }) => row.id);

    const workspaceSkills = visible.filter((s) => s.scope === "workspace");
    const seen = new Set(workspaceSkills.map(({ row }) => row.name));
    const skills = [
      ...workspaceSkills,
      ...visible.filter(
        (s) => s.scope === "organization" && !seen.has(s.row.name),
      ),
    ]
      .filter(({ row }) => !row.disableModelInvocation)
      .map(({ row }) => ({ name: row.name, description: row.description }));

    return { skills, permittedSkillIds };
  },

  async getMcp(id, orgId, workspaceId) {
    const found = await resolveScoped(db, "mcp", id, {
      orgId,
      workspaceId,
    });
    return found?.row ?? null;
  },

  async saveMcpToolListing(id, listing, fetchedAt) {
    await db
      .update(mcpTable)
      .set({
        lastKnownToolListing: listing,
        lastKnownToolListingFetchedAt: fetchedAt,
      })
      .where(eq(mcpTable.id, id));
  },

  async setMcpFetchFailedAt(id, failedAt) {
    await db
      .update(mcpTable)
      .set({ lastFetchFailedAt: failedAt })
      .where(eq(mcpTable.id, id));
  },

  async getSubAgentsByIds(ids, orgId, workspaceId) {
    const visible = await listScopedByIds(db, "agent", ids, {
      orgId,
      workspaceId,
    });

    const byId = new Map(visible.map(({ row }) => [row.id, row]));
    return ids
      .map((id) => byId.get(id))
      .filter((row): row is AgentRow => row !== undefined);
  },

  async getArchivedAgentIds(ids, orgId, workspaceId) {
    if (ids.length === 0) return new Set();
    const rows = await db
      .select({ id: agentTable.id })
      .from(agentTable)
      .leftJoin(
        attachmentTable,
        and(
          eq(attachmentTable.resourceId, agentTable.id),
          eq(attachmentTable.resourceType, "agent"),
          eq(attachmentTable.workspaceId, workspaceId),
        ),
      )
      .where(
        and(
          inArray(agentTable.id, ids),
          isNotNull(agentTable.archivedAt),
          or(
            eq(agentTable.workspaceId, workspaceId),
            and(
              isNull(agentTable.workspaceId),
              eq(agentTable.organizationId, orgId),
              isNotNull(attachmentTable.id),
            ),
          ),
        ),
      );
    return new Set(rows.map((row) => row.id));
  },

  async getUserTimezone(userId) {
    const rows = await db
      .select({ timezone: userTable.timezone })
      .from(userTable)
      .where(eq(userTable.id, userId))
      .limit(1);
    return rows[0]?.timezone ?? null;
  },

  async getUserContexts(userId) {
    const rows = await db
      .select({ content: contextTable.content })
      .from(contextTable)
      .where(eq(contextTable.userId, userId))
      .limit(1);

    return { global: rows[0]?.content };
  },

  async getMemorySnapshot(args) {
    return retrieveMemorySnapshot(args);
  },

  async getSandboxEnvKeys(workspaceId) {
    const [row] = await db
      .select({
        adminEnv: sandboxTable.adminEnv,
        userEnv: sandboxTable.userEnv,
      })
      .from(sandboxTable)
      .where(eq(sandboxTable.workspaceId, workspaceId))
      .limit(1);
    if (!row) return [];
    return Object.keys({ ...row.userEnv, ...row.adminEnv });
  },

  async getA2aEndpointSearch(endpointId) {
    const [row] = await db
      .select({ search: a2aEndpointTable.search })
      .from(a2aEndpointTable)
      .where(eq(a2aEndpointTable.id, endpointId))
      .limit(1);
    return row?.search ?? false;
  },
};

export type SearchResolution =
  { kind: "none" } | { kind: "native" } | { kind: "backend"; backend: string };

export const resolveSearchMode = (
  requestedSearch: boolean | undefined,
  provider: Pick<ProviderRow, "providerType" | "apiMode" | "searchSource">,
): SearchResolution => {
  if (!requestedSearch) return { kind: "none" };
  const source = provider.searchSource;
  if (!source || source === SEARCH_SOURCE_NONE) return { kind: "none" };
  if (source !== SEARCH_SOURCE_NATIVE) {
    return { kind: "backend", backend: source };
  }
  if (providerHasNativeSearch(provider)) return { kind: "native" };
  return { kind: "none" };
};

const resolveSearchTools = async (
  resolution: SearchResolution,
  opened: Pick<OpenedProvider, "searchTools">,
  provider: Pick<ProviderRow, "id">,
  ctx: WithCoreRegistrar<WebBackendContext>,
  signal: AbortSignal | undefined,
): Promise<Record<string, Tool>> => {
  const turnCtx = { ...ctx, providerId: provider.id };

  if (resolution.kind === "none") return {};
  if (resolution.kind === "native") return opened.searchTools?.() ?? {};

  const registration = getWebBackend(resolution.backend);
  if (!registration) {
    logger.warn(
      {
        orgId: ctx.orgId,
        workspaceId: ctx.workspaceId,
        providerId: provider.id,
        searchSource: resolution.backend,
      },
      "provider.searchSource references an unregistered web backend; serving no search tools this turn",
    );
    return {};
  }
  return registration.buildTurnTools(turnCtx, signal);
};

const buildSearchTools = async (
  requested: boolean,
  provider: ProviderRow,
  opened: Pick<OpenedProvider, "searchTools">,
  ctx: WithCoreRegistrar<WebBackendContext>,
  signal: AbortSignal | undefined,
): Promise<{
  resolution: SearchResolution;
  tools: Record<string, Tool>;
}> => {
  const resolution = resolveSearchMode(requested, provider);
  return {
    resolution,
    tools: await resolveSearchTools(resolution, opened, provider, ctx, signal),
  };
};

const resolveMemoryCaller = (
  principal: Principal | undefined,
): MemorySearchCaller | null => {
  if (!principal) return null;
  if (principal.kind === "user") return { kind: "user" };
  if (principal.kind === "trigger") return { kind: "trigger" };
  if (principal.kind === "a2a") {
    return { kind: "a2a", tokenId: principal.tokenId };
  }
  return null;
};

export const prepareTurn = async (
  input: PrepareTurnInput,
  queries: TurnQueries,
): Promise<Turn> => {
  const {
    orgId,
    workspaceId,
    user,
    request,
    messages,
    agentSessionSummaries,
    origin,
    frontendUrl,
    runMode,
    a2aClientName,
    principal,
    onActivity,
    run,
    signal,
    fallbackAllowed = false,
    ownSession = false,
    resolvedContext,
  } = input;

  const workspace = await queries.getWorkspace(workspaceId);
  if (!workspace) {
    throw new NotFoundError(`Workspace '${workspaceId}' not found`);
  }

  // why: org identity is framing only; a missing org row must not fail the turn
  const [organization, profileTimezone] = await Promise.all([
    queries.getOrganization(orgId),
    queries.getUserTimezone(user.id),
  ]);

  const context = await resolveTurnContext(
    queries,
    request,
    orgId,
    workspaceId,
    input.sessionId,
    fallbackAllowed,
    resolvedContext,
  );
  const { provider, agent, resolvedModelId } = context;
  const rootPrincipal = principal ? rootPrincipalOf(principal) : undefined;
  const a2aEndpointId =
    rootPrincipal?.kind === "a2a" ? rootPrincipal.endpointId : undefined;
  const a2aEndpointAllowsSearch = a2aEndpointId
    ? await queries.getA2aEndpointSearch(a2aEndpointId)
    : true;
  const searchRequested = agent.search === true && a2aEndpointAllowsSearch;
  const primaryTextBudget = maxExtractedTextCharsForModel(
    provider,
    resolvedModelId,
  );
  const textBudgetChars = Math.min(
    primaryTextBudget,
    context.fallback?.plan.textBudgetChars ?? primaryTextBudget,
  );

  const opened = openProvider(provider, { sessionId: input.sessionId });

  const scope: ToolSessionScope = {
    orgId,
    workspaceId,
    userId: user.id,
    frontendUrl,
    sessionId: input.sessionId,
    textBudgetChars,
    // why: Tools need a zone; the prompt states only the profile's
    timezone: profileTimezone ?? env().TIMEZONE,
  };
  // why: opened here, before Promise.all; delegates built in it take the promise, not the session
  const sessionPromise = openToolSession(scope, agent, queries, {
    signal,
    interactive: runMode === "interactive",
  });
  // why: try starts here; a Promise.all rejection would leave the session resolving unowned
  try {
    const registerCloser = deferCloserRegistrar(sessionPromise);

    // why: Memory off in the Workspace suppresses the block even if a snapshot was stored earlier
    const includeMemories =
      input.includeMemories && workspace.memoryExtractionProviderId != null;

    const memoryPromise = resolveMemories(
      queries,
      agent.id,
      workspaceId,
      input.sessionId,
      input.memorySnapshot,
      includeMemories,
      textBudgetChars,
    );

    const [
      session,
      { skills, permittedSkillIds },
      userContexts,
      { memoriesBlock, userFacts },
      sandboxEnvKeys,
      { resolution: searchResolution, tools: searchTools },
    ] = await Promise.all([
      sessionPromise,
      loadSkills(queries, agent, orgId, workspaceId),
      queries.getUserContexts(user.id),
      memoryPromise,
      queries.getSandboxEnvKeys(workspaceId),
      buildSearchTools(
        searchRequested,
        provider,
        opened,
        {
          orgId,
          workspaceId,
          userId: user.id,
          registerCloser,
        },
        signal,
      ),
    ]);

    const delegatedPromptContext: DelegatedPromptContext = {
      orgId,
      workspace: { id: workspaceId, context: workspace.context ?? undefined },
      user: {
        id: user.id,
        name: user.name,
        globalContext: userContexts.global,
        timezone: profileTimezone ?? undefined,
      },
      organizationIdentityContext: organization?.identityContext,
      sandboxEnvKeys,
      ...(a2aClientName !== undefined ? { a2aClientName } : {}),
    };

    const { subAgents, unavailableSubAgents, subAgentTools } =
      await loadSubAgents({
        queries,
        agent,
        scope,
        session,
        run,
        fallbackAllowed,
        userFacts,
        promptContext: delegatedPromptContext,
        backgroundDelegation: ownSession,
        signal,
        searchAllowedByRun: a2aEndpointAllowsSearch,
      });

    // why: a cancelled turn serves none because it is torn down, not because search was unavailable
    const searchUnavailable =
      !signal?.aborted &&
      searchRequested &&
      // why: the UI hides search for a Provider with no source; an A2A endpoint asks for it regardless
      (searchResolution.kind !== "none" || a2aClientName !== undefined) &&
      Object.keys(searchTools).length === 0;

    // why: order is precedence: search beats session tools, sub-agent tools beat search
    const tools: Record<string, Tool> = { ...session.tools };
    Object.assign(tools, searchTools);
    Object.assign(tools, subAgentTools);

    const memoryCaller = resolveMemoryCaller(principal);
    const pastSessionCaller = includeMemories ? memoryCaller : null;
    const includePastSessionTools = pastSessionCaller !== null;
    if (pastSessionCaller) {
      Object.assign(
        tools,
        createPastSessionTools({
          orgId,
          workspaceId,
          agentId: agent.id,
          sessionId: input.sessionId,
          textBudgetChars,
          caller: pastSessionCaller,
        }),
      );
    }

    const includeDelegatedTaskTools =
      agent.subAgentIds.length > 0 &&
      (principal?.kind === "user" || principal?.kind === "trigger");
    if (includeDelegatedTaskTools) {
      Object.assign(
        tools,
        createDelegatedTaskTools({
          orgId,
          workspaceId,
          agentId: agent.id,
          sessionId: input.sessionId,
          textBudgetChars,
        }),
      );
    }

    const includeMemoryFactTools =
      includeMemories && principal?.kind === "user";
    if (includeMemoryFactTools) {
      Object.assign(
        tools,
        createMemoryFactTools({
          orgId,
          workspaceId,
          agentId: agent.id,
          sessionId: input.sessionId,
          ownerId: user.id,
          frontendUrl,
          promptFacts: userFacts,
        }),
      );
    }

    const stable: SystemPromptStableContext = {
      workspace: { id: workspaceId, context: workspace.context ?? undefined },
      agent,
      user: {
        id: user.id,
        name: user.name,
        globalContext: userContexts.global,
        timezone: profileTimezone ?? undefined,
      },
      memoriesBlock,
      pastSessionTools: includePastSessionTools
        ? {
            search: Object.hasOwn(tools, SEARCH_PAST_SESSIONS_TOOL_NAME),
            read: Object.hasOwn(tools, READ_PAST_SESSION_TOOL_NAME),
          }
        : undefined,
      delegatedTaskTools:
        Object.hasOwn(tools, LIST_DELEGATED_TASKS_TOOL_NAME) &&
        Object.hasOwn(tools, READ_DELEGATED_TASK_TOOL_NAME),
      factTools: includeMemoryFactTools
        ? {
            remember: Object.hasOwn(tools, REMEMBER_FACT_TOOL_NAME),
            forget: Object.hasOwn(tools, FORGET_FACT_TOOL_NAME),
          }
        : undefined,
      fsDownloadAvailable: Object.hasOwn(tools, "fsDownload"),
      sandboxToolsAvailable: Object.hasOwn(tools, "shellExec"),
      skills,
      subAgents,
      unavailableSubAgents,
      sandboxEnvKeys,
      runMode,
      a2aClientName,
      backgroundDelegation: ownSession,
      securityGuardrails: context.guardrails,
      organizationIdentityContext: organization?.identityContext,
    };

    const systemPrompt = renderSystemPrompt(stable);
    const fallbackSystem = context.fallback
      ? renderSystemPrompt({
          ...stable,
          securityGuardrails: context.fallback.guardrails,
        })
      : undefined;

    addSkillTools(tools, {
      orgId,
      workspaceId,
      permittedSkillIds,
      hasSandboxToolSet: agent.toolSetIds.includes(SANDBOX_TOOLSET_ID),
    });

    const wrappedTools = onActivity
      ? wrapToolsWithActivity(tools, onActivity)
      : tools;

    const summaryReasoning = thinkingOffCallSettings(
      provider,
      resolvedModelId,
      agent,
    );
    // why: summary applied before file inlining, so files it covers are not fetched
    const summaryRead = await beforeTurn({
      agentSessionId: run?.runId,
      path: messages,
      summaries: agentSessionSummaries ?? [],
      allowLeafSummary: request.automatic === true,
      contextWindow: context.plan.contextWindow,
      textBudgetChars,
      model: context.plan.model,
      modelId: context.resolvedModelId,
      outputCeiling: context.plan.maxOutputTokens,
      ...(Object.keys(summaryReasoning).length > 0
        ? { reasoningSettings: summaryReasoning }
        : {}),
      readOnlyToolNames: session.readOnlyToolNames,
      signal,
    });

    const passthroughFileTypes = passthroughFileTypesForModel(
      provider,
      resolvedModelId,
    );
    const { messages: inlinedMessages, cappedFileParts } =
      await normalizeFileParts(
        origin && run
          ? await inlineFileUrls(summaryRead.messages, origin, {
              orgId,
              workspaceId,
              // why: a Session run's id is its Session's id, the prefix AgentSessionSink stored files under
              agentSessionId: run.runId,
            })
          : summaryRead.messages,
        passthroughFileTypes,
        {
          maxExtractedTextChars: textBudgetChars,
        },
      );

    // why: the full path, not the summarised messages; covered readings keep clearing engaged
    const priorOccupancyReadings = occupancyReadingsOf(messages);
    const initialOccupancy = initialOccupancyFrom(priorOccupancyReadings);

    return {
      stream: {
        ...context.plan,
        tools: wrappedTools,
        system: systemPrompt,
        messages: inlinedMessages,
        ...(summaryRead.summaryId ? { summaryId: summaryRead.summaryId } : {}),
        readOnlyToolNames: session.readOnlyToolNames,
        gateScope: session.gateScope,
        ...(initialOccupancy !== undefined ? { initialOccupancy } : {}),
        ...(priorOccupancyReadings.length > 0
          ? { priorOccupancyReadings }
          : {}),
      },
      resolved: {
        agentId: context.resolvedAgentId,
        providerId: context.resolvedProviderId,
        modelId: context.modelReference,
      },
      resolvedModelId: context.resolvedModelId,
      passthroughFileTypes,
      searchUnavailable,
      ...(cappedFileParts.length > 0 ? { cappedFileParts } : {}),
      ...(context.fallback && fallbackSystem !== undefined
        ? {
            fallback: {
              plan: context.fallback.plan,
              system: fallbackSystem,
            },
          }
        : {}),
      unloadedToolSets: session.unloadedToolSets,
      ...(summaryRead.backstopEngaged
        ? { summaryBackstop: true as const }
        : {}),
      dispose: session.dispose,
    };
  } catch (error) {
    await sessionPromise.then((session) => session.dispose()).catch(() => {});
    throw error;
  }
};

export const validateTurnAttachments = async (
  args: Pick<TurnInput, "request" | "messages"> & {
    orgId: string;
    workspaceId: string;
    sessionId: string;
  },
  queries: TurnQueries,
): Promise<TurnContext | undefined> => {
  if (!messagesHaveFileParts(args.messages)) return undefined;

  let context: TurnContext | undefined;
  let passthroughFileTypes: string[] = [];
  try {
    context = await resolveTurnContext(
      queries,
      args.request,
      args.orgId,
      args.workspaceId,
      args.sessionId,
      false,
    );
    passthroughFileTypes = passthroughFileTypesForModel(
      context.provider,
      context.resolvedModelId,
    );
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) {
      throw error;
    }
    // why: a transient or unresolvable model must not skip the gate; the strictest pass-through set refuses model-dependent files while text/extracted files are still judged
    logger.error(
      { err: error, sessionId: args.sessionId },
      "Could not resolve the model for attachment validation; failing closed",
    );
  }

  await assertFilePartsSupported(args.messages, passthroughFileTypes);
  return context;
};

const resolveMemories = async (
  queries: TurnQueries,
  agentId: string,
  workspaceId: string,
  sessionId: string,
  memorySnapshot: string | undefined,
  includeMemories: boolean,
  textBudgetChars: number,
): Promise<{ memoriesBlock: string; userFacts: MemoryFact[] }> => {
  if (!includeMemories) return { memoriesBlock: "", userFacts: [] };
  const snapshot =
    (memorySnapshot !== undefined
      ? parseMemorySnapshot(memorySnapshot)
      : null) ??
    (await queries.getMemorySnapshot({
      agentId,
      workspaceId,
      excludeAgentSessionId: sessionId,
    }));
  return {
    memoriesBlock: renderMemorySnapshot(snapshot, textBudgetChars),
    userFacts: snapshot.facts,
  };
};

const resolveFallbackOrLog = async (
  agent: FallbackAgentSource & { id: string },
  scope: { orgId: string; workspaceId: string; sessionId: string },
  queries: TurnQueries,
  message: string,
): Promise<GenerationPlan | undefined> => {
  try {
    return await resolveFallbackGeneration(agent, scope, queries);
  } catch (error) {
    logger.warn(
      {
        agentId: agent.id,
        fallbackProviderId: agent.fallbackProviderId,
        fallbackModelId: agent.fallbackModelId,
        error,
      },
      message,
    );
    return undefined;
  }
};

const resolveTurnContext = async (
  queries: TurnQueries,
  data: TurnRequest,
  orgId: string,
  workspaceId: string,
  sessionId: string,
  fallbackAllowed: boolean,
  resolvedContext?: TurnContext,
): Promise<TurnContext> => {
  const { agentId } = data;
  if (!agentId) {
    throw new ValidationError(AGENT_REQUIRED_MESSAGE);
  }

  let base: Omit<TurnContext, "fallback">;
  if (resolvedContext !== undefined) {
    base = resolvedContext;
  } else {
    const agent = await queries.getAgent(agentId, orgId, workspaceId);
    if (!agent) throw new NotFoundError(`Agent '${agentId}' not found`);

    const source: GenerationSource = { agent };
    const { plan, provider, resolvedModelId, modelReference, guardrails } =
      await resolveGenerationPlan(
        source,
        { orgId, workspaceId, sessionId },
        queries,
      );
    base = {
      provider,
      agent,
      modelReference,
      resolvedModelId,
      resolvedProviderId: provider.id,
      resolvedAgentId: agentId,
      plan,
      guardrails,
    };
  }

  let fallback: GenerationPlan | undefined;
  if (fallbackAllowed) {
    fallback = await resolveFallbackOrLog(
      base.agent,
      { orgId, workspaceId, sessionId },
      queries,
      "Fallback model did not resolve; the run will use the primary only",
    );
  }

  return {
    ...base,
    ...(fallback ? { fallback } : {}),
  };
};

const loadSkills = async (
  queries: TurnQueries,
  agent: AgentRow | undefined,
  orgId: string,
  workspaceId: string,
): Promise<{
  skills: Array<Pick<Skill, "name" | "description">>;
  permittedSkillIds: string[];
}> => {
  if (!agent || agent.skillIds.length === 0) {
    return { skills: [], permittedSkillIds: [] };
  }
  return queries.getSkillsByIds(agent.skillIds, orgId, workspaceId);
};

const UNRESOLVED_SUB_AGENT_REASON =
  "not available in this workspace — it is a shared agent that is not attached here";

const loadSubAgents = async ({
  queries,
  agent,
  scope,
  session,
  run,
  fallbackAllowed,
  userFacts,
  promptContext,
  backgroundDelegation = false,
  signal,
  searchAllowedByRun = true,
}: {
  queries: TurnQueries;
  agent: AgentRow | undefined;
  scope: ToolSessionScope;
  session: ToolSession;
  run: ParentRunContext | undefined;
  fallbackAllowed: boolean;
  userFacts: MemoryFact[];
  promptContext: DelegatedPromptContext;
  backgroundDelegation?: boolean;
  signal?: AbortSignal;
  searchAllowedByRun?: boolean;
}): Promise<{
  subAgents: SubAgentCatalogueEntry[];
  unavailableSubAgents: SubAgentFailure[];
  subAgentTools: Record<string, Tool>;
}> => {
  if (!agent || agent.subAgentIds.length === 0) {
    return {
      subAgents: [],
      unavailableSubAgents: [],
      subAgentTools: {},
    };
  }

  const { orgId, workspaceId, sessionId } = scope;
  const assignedIds = [...new Set(agent.subAgentIds)];
  const subAgentRecords = await queries.getSubAgentsByIds(
    assignedIds,
    orgId,
    workspaceId,
  );

  // why: by id alone; reading a name off an unattached Agent's row crosses the boundary
  const resolvedIds = new Set(subAgentRecords.map((sa) => sa.id));
  const missingIds = assignedIds.filter((id) => !resolvedIds.has(id));
  const archivedIds = await queries.getArchivedAgentIds(
    missingIds,
    orgId,
    workspaceId,
  );
  const unresolved: SubAgentFailure[] = missingIds
    .filter((id) => !archivedIds.has(id))
    .map((id) => ({ id, reason: UNRESOLVED_SUB_AGENT_REASON }));

  const subAgentLookup = new Map<
    string,
    { search: boolean; provider: ProviderRow }
  >();
  const {
    tools: subAgentTools,
    catalogue,
    failures,
  } = await createDelegateTools(
    subAgentRecords,
    async (subAgent) => {
      const resolved = await resolveGenerationPlan(
        { agent: subAgent },
        { orgId, workspaceId, sessionId },
        queries,
      );
      subAgentLookup.set(subAgent.id, {
        search: subAgent.search === true,
        provider: resolved.provider,
      });
      if (!fallbackAllowed) return resolved;
      const fallback = await resolveFallbackOrLog(
        subAgent,
        { orgId, workspaceId, sessionId },
        queries,
        "Sub-Agent fallback model did not resolve; its run will use the primary only",
      );
      return fallback ? { ...resolved, fallback } : resolved;
    },
    async (
      subAgentId: string,
      toolSetIds: string[],
      sessionId: string,
      nestedBudget?: number,
      toolLoad?: SubAgentToolLoad,
    ) => {
      const opened = await openSubAgentToolSession(
        session,
        scope,
        { id: subAgentId, toolSetIds },
        sessionId,
        nestedBudget,
        queries,
        toolLoad ?? { closeWithParentSession: true },
      );
      const subAgent = subAgentLookup.get(subAgentId);
      let searchTools: Record<string, Tool> = {};
      if (subAgent?.search && searchAllowedByRun) {
        ({ tools: searchTools } = await buildSearchTools(
          true,
          subAgent.provider,
          openProvider(subAgent.provider, { sessionId }),
          {
            orgId,
            workspaceId,
            userId: scope.userId,
            registerCloser: opened.registerCloser,
          },
          toolLoad?.signal ?? signal,
        ));
      }
      return {
        tools: { ...opened.tools, ...searchTools },
        readOnlyToolNames: opened.readOnlyToolNames,
        gateScope: opened.gateScope,
        dispose: opened.dispose,
        unloadedToolSets: opened.unloadedToolSets,
      };
    },
    promptContext,
    (subAgent) => loadSkills(queries, subAgent, orgId, workspaceId),
    run,
    unresolved,
    scope.textBudgetChars,
    userFacts,
    backgroundDelegation,
  );

  return {
    subAgents: catalogue,
    unavailableSubAgents: failures,
    subAgentTools,
  };
};
