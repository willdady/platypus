"use client";

import { useState } from "react";
import { ItemActions } from "@/components/ui/item";
import { Button } from "@/components/ui/button";
import { ArchivedAgentsSection } from "@/components/archived-agents-section";
import { AgentAvatar } from "@/components/agent-avatar";
import { ArchiveAgentDialog } from "@/components/archive-agent-dialog";
import { CloneDialog } from "@/components/clone-dialog";
import { EmptyCard } from "@/components/empty-card";
import { EntityCardList } from "@/components/entity-card-list";
import {
  ButtonRowSkeleton,
  CardGridSkeleton,
  IconButtonSkeleton,
  SkeletonLine,
} from "@/components/list-skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { RowActionsMenu, type RowAction } from "@/components/row-actions-menu";
import { CountTooltip } from "@/components/count-tooltip";
import {
  ArrowUpFromLine,
  Bot,
  Loader2,
  Pin,
  PinOff,
  Plus,
  Wrench,
  Sparkles,
} from "lucide-react";
import {
  agentCreateSchema,
  AGENT_NAME_MAX_LENGTH,
  type Agent,
  type AgentResponse,
  type ArchivedAgent,
  type Provider,
  type ToolSet,
  type Skill,
} from "@platypus/schemas";
import { useScopedList } from "@/hooks/use-scoped-list";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useWorkspaceOpenAgent } from "@/hooks/use-workspace-open-agent";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import {
  canCreateAgent,
  canManageSharedResource,
  canPinAgent,
} from "@/lib/authorization";
import { ListError, ListState } from "@/components/list-state";
import { ListToolbar } from "@/components/list-toolbar";
import { SearchInput } from "@/components/search-input";
import {
  AttachSharedAction,
  DetachSharedDialog,
  PromoteSharedDialog,
} from "@/components/shared-resource-actions";
import { writeEntity, type Scope, type Serialized } from "@/lib/api-write";
import { pinAgent } from "@/lib/pin";
import { parseCloneBody } from "@/lib/parse-write-body";
import { splitPinned } from "@/lib/pinned-agents";
import { pickKeys, sortByName } from "@/lib/utils";
import { FirstAgentForm } from "@/components/first-agent-form";
import { ListFooter, ListPagination } from "@/components/list-pagination";
import { shouldOfferFirstAgent } from "@/lib/first-agent";
import { ARCHIVED_AGENTS_ENTITY } from "@/lib/agent-archive";
import {
  agentListPollIntervalMs,
  filterAgentsByName,
} from "@/lib/agent-sidebar";
import {
  usePromoteShared,
  useSharedDetach,
} from "@/hooks/use-shared-resource-actions";
import { useListParams, useSearchParamInput } from "@/hooks/use-list-params";
import { useOptimisticRows } from "@/hooks/use-optimistic-rows";
import { orgRoutes, withSessionsTray, workspaceRoutes } from "@/lib/routes";

type SerializedAgent = Serialized<AgentResponse>;

const agentCardActionsClassName =
  "basis-full justify-between pl-16 xl:basis-auto xl:pl-0";

export function AgentCardsSkeleton({ cards }: { cards?: number }) {
  return (
    <CardGridSkeleton
      cards={cards}
      media
      className="items-stretch"
      extra={
        <div className="flex gap-3 mt-auto">
          {["w-16", "w-14", "w-20"].map((width) => (
            <SkeletonLine
              key={width}
              lineClassName="h-4"
              className={`h-3 ${width}`}
            />
          ))}
        </div>
      }
      actions={
        <ItemActions
          data-testid="skeleton-card-actions"
          className={agentCardActionsClassName}
        >
          <Skeleton className="h-8 w-24" />
          <IconButtonSkeleton />
        </ItemActions>
      }
    />
  );
}

const AGENTS_PAGE_SIZE = 8;

export function AgentsList({
  orgId,
  workspaceId,
}: {
  orgId: string;
  workspaceId: string;
}) {
  const { actor, ownsWorkspace } = useAuth();
  const backendUrl = useBackendUrl();
  const router = useRouter();
  const [agentToClone, setAgentToClone] = useState<SerializedAgent | null>(
    null,
  );
  const [agentToArchive, setAgentToArchive] = useState<SerializedAgent | null>(
    null,
  );
  const { page: pageItems } = useListParams("agentsPage");
  const { value: nameFilter, onValueChange: setNameFilter } =
    useSearchParamInput("agentQuery", "agentsPage");

  const scope: Scope = { orgId, workspaceId };
  const routes = workspaceRoutes(orgId, workspaceId);
  const opener = useWorkspaceOpenAgent();

  const {
    data: agentsData,
    results: allAgents,
    error: agentsError,
    isLoading,
    mutate,
  } = useScopedList<SerializedAgent>("agents", scope, {
    refreshInterval: (latest) => agentListPollIntervalMs(latest?.results ?? []),
  });

  const {
    data: toolSetsData,
    results: toolSets,
    error: toolSetsError,
    isLoading: isLoadingToolSets,
    mutate: mutateToolSets,
  } = useScopedList<ToolSet>("tools", scope);
  const toolSetsFailed = Boolean(toolSetsError && !toolSetsData);

  const { results: providers, data: providersData } = useScopedList<Provider>(
    "providers",
    scope,
  );

  const {
    data: skillsData,
    results: skills,
    error: skillsError,
    isLoading: isLoadingSkills,
    mutate: mutateSkills,
  } = useScopedList<Skill>("skills", scope);
  const skillsFailed = Boolean(skillsError && !skillsData);

  const orgAgentDetach = useSharedDetach<SerializedAgent>({
    resourceType: "agent",
    scope,
    mutate,
  });

  const promote = usePromoteShared<SerializedAgent>({
    entity: "agents",
    scope,
    mutate,
  });

  const pins = useOptimisticRows<SerializedAgent>();
  const togglePin = (agent: SerializedAgent) => {
    if (!backendUrl) return;
    const pinned = !agent.isPinned;
    void pins.run(
      agent.id,
      { isPinned: pinned },
      () => pinAgent(backendUrl, scope, agent.id, pinned),
      mutate,
    );
  };

  const { results: archivedAgents } = useScopedList<ArchivedAgent>(
    ARCHIVED_AGENTS_ENTITY,
    scope,
  );
  const hasArchived = archivedAgents.length > 0;

  const agents = sortByName(pins.apply(allAgents));
  const { pinned: pinnedAgents, unpinned: unpinnedAgents } = splitPinned(
    filterAgentsByName(agents, nameFilter),
  );
  const page = pageItems(unpinnedAgents, AGENTS_PAGE_SIZE);

  const canManageShared = canManageSharedResource(actor, workspaceId);
  const canPin = canPinAgent(ownsWorkspace);
  const canCreate = canCreateAgent(ownsWorkspace);
  const canClone = canCreate;
  const offerFirstAgent = shouldOfferFirstAgent({
    canCreate,
    isLoading,
    agentsData,
    agents: allAgents,
    agentsError,
    providersData,
    providers,
  });

  const getToolSetNames = (toolSetIds: string[]) => {
    if (toolSetIds.length === 0) return [];
    return toolSetIds
      .map((id) => toolSets.find((ts) => ts.id === id)?.name)
      .filter(Boolean) as string[];
  };

  const getSkillNames = (skillIds: string[]) => {
    if (skillIds.length === 0) return [];
    return skillIds
      .map((id) => skills.find((s) => s.id === id)?.name)
      .filter(Boolean) as string[];
  };

  const getSubAgentNames = (subAgentIds: string[]) => {
    if (subAgentIds.length === 0) return [];
    return subAgentIds
      .map((id) => agents.find((a) => a.id === id)?.name)
      .filter(Boolean) as string[];
  };

  const cloneReferences = (agent: SerializedAgent) => {
    const keep = (ids: string[] | undefined, visible: { id: string }[]) =>
      ids?.filter((id) => visible.some((resource) => resource.id === id));
    const kept = {
      subAgentIds: keep(agent.subAgentIds, agents),
      skillIds: keep(agent.skillIds, skills),
      toolSetIds: keep(agent.toolSetIds, toolSets),
    };
    const dropped = (
      [
        ["sub-agent", agent.subAgentIds, kept.subAgentIds],
        ["skill", agent.skillIds, kept.skillIds],
        ["tool set", agent.toolSetIds, kept.toolSetIds],
      ] as const
    )
      .map(([noun, ids, keptIds]) => {
        const count = (ids?.length ?? 0) - (keptIds?.length ?? 0);
        return count && `${count} ${noun}${count === 1 ? "" : "s"}`;
      })
      .filter(Boolean);
    return { kept, dropped };
  };

  const createClone = (
    agent: SerializedAgent,
    references: ReturnType<typeof cloneReferences>["kept"],
    cloneName: string,
    url: string,
  ) => {
    const sanitizedData = Object.fromEntries(
      Object.entries({
        ...pickKeys(agent, agentCreateSchema.shape),
        ...references,
        name: cloneName,
      }).map(([key, value]) => [key, value === null ? undefined : value]),
    );

    // why: Object.fromEntries erases its keys, so re-parse against the strict create schema
    const parsed = parseCloneBody(
      agentCreateSchema,
      sanitizedData,
      "This Agent cannot be cloned.",
    );
    if (!parsed.ok) return Promise.resolve(parsed.outcome);

    return writeEntity<"agents", Agent>(url, "agents", scope, {
      data: parsed.data,
    });
  };

  const referencesReady =
    !isLoadingToolSets && !isLoadingSkills && !toolSetsError && !skillsError;
  const toolSetsUnavailable = isLoadingToolSets || toolSetsFailed;
  const skillsUnavailable = isLoadingSkills || skillsFailed;

  const renderMenu = (agent: SerializedAgent) => {
    const isOrgScoped = agent.scope === "organization";
    const pinAction: RowAction[] = canPin
      ? [
          {
            label: agent.isPinned ? "Unpin" : "Pin",
            icon: agent.isPinned ? <PinOff /> : <Pin />,
            onSelect: () => togglePin(agent),
            disabled: pins.isPending(agent.id),
          },
        ]
      : [];

    if (isOrgScoped) {
      return (
        <RowActionsMenu
          name={agent.name}
          shared
          edit={
            canManageShared
              ? { href: orgRoutes(orgId).settings.agentDetail(agent.id) }
              : undefined
          }
          actions={pinAction}
          clone={
            canClone ? { onSelect: () => setAgentToClone(agent) } : undefined
          }
          remove={
            canManageShared
              ? { onSelect: () => orgAgentDetach.request(agent) }
              : undefined
          }
        />
      );
    }

    return (
      <RowActionsMenu
        name={agent.name}
        edit={{ href: routes.agents.detail(agent.id) }}
        actions={[
          ...pinAction,
          ...(canManageShared
            ? [
                {
                  label: "Promote to organization",
                  icon: <ArrowUpFromLine />,
                  onSelect: () => promote.open(agent),
                },
              ]
            : []),
        ]}
        clone={{ onSelect: () => setAgentToClone(agent) }}
        archive={
          ownsWorkspace
            ? { onSelect: () => setAgentToArchive(agent) }
            : undefined
        }
      />
    );
  };

  // why: only references that resolve here — a detached one must drop out of count and tooltip
  const renderMeta = (agent: SerializedAgent) => {
    const toolSetNames = getToolSetNames(agent.toolSetIds);
    const skillNames = getSkillNames(agent.skillIds);
    const subAgentNames = getSubAgentNames(agent.subAgentIds);
    return (
      <div className="flex h-4 items-center gap-3 mt-auto overflow-hidden text-xs text-muted-foreground">
        {!toolSetsUnavailable && (
          <CountTooltip
            icon={<Wrench className="size-3" />}
            noun="tool set"
            names={toolSetNames}
          />
        )}
        {!skillsUnavailable && (
          <CountTooltip
            icon={<Sparkles className="size-3" />}
            noun="skill"
            names={skillNames}
          />
        )}
        <CountTooltip
          icon={<Bot className="size-3" />}
          noun="sub-agent"
          names={subAgentNames}
        />
      </div>
    );
  };

  const cloneRefs = agentToClone && cloneReferences(agentToClone);

  const actions = (
    <>
      <Button variant={agents.length ? "outline" : "default"} asChild>
        <Link href={routes.agents.create}>
          <Plus /> Create agent
        </Link>
      </Button>
      {canManageShared && (
        <AttachSharedAction
          orgId={orgId}
          workspaceId={workspaceId}
          resourceType="agent"
          label="Attach shared agent"
          resources={agents}
          onAttached={mutate}
        />
      )}
    </>
  );

  return (
    <>
      {(isLoading || agents.length > 0) && (
        <ListToolbar>
          <SearchInput
            placeholder="Search agents..."
            aria-label="Search agents"
            value={nameFilter}
            onValueChange={setNameFilter}
            className="w-full sm:w-64"
          />
        </ListToolbar>
      )}
      {(toolSetsFailed || skillsFailed) && (
        <div className="mb-4 flex flex-col gap-2">
          {toolSetsFailed && (
            <ListError
              error={toolSetsError}
              subject="tool sets"
              onRetry={() => void mutateToolSets()}
            />
          )}
          {skillsFailed && (
            <ListError
              error={skillsError}
              subject="skills"
              onRetry={() => void mutateSkills()}
            />
          )}
        </div>
      )}
      <EntityCardList
        items={page.items}
        groups={
          pinnedAgents.length
            ? [
                {
                  heading: (
                    <>
                      <Pin className="size-4" /> Pinned
                    </>
                  ),
                  items: pinnedAgents,
                  "aria-label": "Pinned agents",
                  separated: true,
                },
              ]
            : undefined
        }
        ghosts={page}
        isLoading={isLoading}
        error={agentsError}
        data={agentsData}
        subject="agents"
        onRetry={() => void mutate()}
        skeleton={
          <>
            <AgentCardsSkeleton />
            <ButtonRowSkeleton
              className="mt-4"
              widths={["w-36", ...(canManageShared ? ["w-44"] : [])]}
            />
          </>
        }
        empty={
          agents.length > 0 ? (
            <ListState variant="empty">No agents match your search.</ListState>
          ) : offerFirstAgent ? (
            <FirstAgentForm
              orgId={orgId}
              workspaceId={workspaceId}
              providers={providers}
            />
          ) : (
            <EmptyCard
              icon={<Bot />}
              title={hasArchived ? "No active agents" : "No agents yet"}
              description={
                hasArchived
                  ? "Archived agents appear in the Archived section below. Create an agent to start talking to it in this workspace."
                  : "Create an agent to start talking to it in this workspace."
              }
              action={actions}
            />
          )
        }
        aria-label="Agents"
        wrap={(agent, card) => card({ className: "items-stretch" })}
        media={(agent) => (
          <AgentAvatar
            agent={agent}
            className="size-12 self-start"
            decorative
          />
        )}
        badges={(agent) =>
          agent.isRunning && (
            <Loader2
              role="img"
              aria-label="Replying"
              className="size-3 shrink-0 animate-spin text-muted-foreground"
            />
          )
        }
        isShared={(agent) => agent.scope === "organization"}
        meta={renderMeta}
        actions={(agent) => (
          <Button size="sm" asChild>
            <Link
              href={routes.agents.sessions(agent.id)}
              // why: a click goes straight to the latest Session, so this route is rarely needed
              prefetch={false}
              onNavigate={(event) => {
                if (!opener) return;
                event.preventDefault();
                void opener.openAgent(agent.id);
              }}
            >
              {opener?.openingAgentId === agent.id && (
                <Loader2 aria-hidden className="animate-spin" />
              )}
              Open
            </Link>
          </Button>
        )}
        actionsClassName={agentCardActionsClassName}
        menu={renderMenu}
      />

      {agents.length > 0 && (
        <ListFooter
          pagination={
            <ListPagination
              page={page}
              param="agentsPage"
              aria-label="Agents pages"
            />
          }
        >
          {actions}
        </ListFooter>
      )}

      <ArchivedAgentsSection
        scope={scope}
        canRestore={ownsWorkspace}
        hrefOf={(agentId) =>
          withSessionsTray(routes.agents.sessions(agentId), agentId)
        }
        onRestored={() => mutate()}
      />

      <DetachSharedDialog
        detach={orgAgentDetach}
        noun="agent"
        canDetach={canManageShared}
        keepsSessions
        orgSettingsHref={(selected) =>
          orgRoutes(orgId).settings.agentDetail(selected.id)
        }
      />

      <PromoteSharedDialog promote={promote} noun="agent" />

      {cloneRefs && agentToClone && (
        <CloneDialog
          noun="agent"
          original={agentToClone.name}
          nameMaxLength={AGENT_NAME_MAX_LENGTH}
          onClose={() => setAgentToClone(null)}
          create={(name, url) =>
            createClone(agentToClone, cloneRefs.kept, name, url)
          }
          disabled={!referencesReady}
          note={
            toolSetsError || skillsError ? (
              <div className="flex flex-col gap-2">
                {toolSetsError ? (
                  <ListError
                    error={toolSetsError}
                    subject="tool sets"
                    onRetry={() => void mutateToolSets()}
                  />
                ) : null}
                {skillsError ? (
                  <ListError
                    error={skillsError}
                    subject="skills"
                    onRetry={() => void mutateSkills()}
                  />
                ) : null}
              </div>
            ) : !referencesReady ? (
              <p className="text-sm text-muted-foreground">
                Loading references...
              </p>
            ) : (
              cloneRefs.dropped.length > 0 && (
                <p className="text-sm text-muted-foreground">
                  Not included, as not attached to this workspace:{" "}
                  {cloneRefs.dropped.join(", ")}.
                </p>
              )
            )
          }
          onCreated={(id) => {
            void mutate();
            router.push(routes.agents.detail(id));
          }}
        />
      )}

      <ArchiveAgentDialog
        agent={agentToArchive}
        orgId={orgId}
        workspaceId={workspaceId}
        onClose={() => setAgentToArchive(null)}
        onArchived={async () => {
          await mutate();
        }}
      />
    </>
  );
}
