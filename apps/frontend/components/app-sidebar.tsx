"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import type { AgentResponse } from "@platypus/schemas";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { useWorkspaceOpenAgent } from "@/hooks/use-workspace-open-agent";
import { useShownAgentId } from "@/hooks/use-shown-agent-id";
import {
  canManageOrgSharedResource,
  canManageSharedResource,
  canPinAgent,
} from "@/lib/authorization";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { useHasNoProviders } from "@/hooks/use-has-no-providers";
import { useOptimisticRows } from "@/hooks/use-optimistic-rows";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadingRegion } from "@/components/list-skeletons";
import { ListError, ListState } from "@/components/list-state";
import { SearchInput } from "@/components/search-input";
import { AgentAvatar } from "@/components/agent-avatar";
import { AgentAvatarGroup } from "@/components/agent-avatar-group";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useMenuTriggerTooltip } from "@/hooks/use-menu-trigger-tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  ChevronRight,
  EllipsisVertical,
  Eye,
  EyeOff,
  Pin,
  PinOff,
  Settings,
} from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  agentListPollIntervalMs,
  filterAgentsByName,
  sortAgentsForSidebar,
} from "@/lib/agent-sidebar";
import { PinnedMark } from "@/components/pinned-mark";
import { pinAgent } from "@/lib/pin";
import { hideAgent } from "@/lib/hide";
import { orgRoutes, workspaceRoutes } from "@/lib/routes";
import { sortByName } from "@/lib/utils";
import { WorkspaceSheetNavigation } from "@/components/workspace-sheet-navigation";
import type { Serialized } from "@/lib/api-write";
import { resolveSubAgents } from "@/lib/sub-agents";
import { useState } from "react";

type SidebarAgent = Serialized<AgentResponse>;
type AgentList = { results: SidebarAgent[] };

// why: shown on the open Agent's row and on hover or focus; a touch screen has no hover, so always there
const agentRowActionClassName =
  "top-3! text-muted-foreground peer-data-[active=true]/menu-button:opacity-100 pointer-coarse:opacity-100!";

function AgentsSkeleton() {
  return (
    <LoadingRegion label="Loading agents">
      <SidebarGroup>
        <SidebarGroupContent>
          <SidebarMenu>
            {Array.from({ length: 5 }, (_, i) => (
              <SidebarMenuItem key={i}>
                <div className="flex h-11 items-center gap-2 px-2">
                  <Skeleton className="size-8 shrink-0 rounded-full" />
                  <Skeleton className="h-4 w-28" />
                </div>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </LoadingRegion>
  );
}

function AgentRowMenu({
  agent,
  settingsHref,
  canManageMarks,
  closeSheet,
  markPending,
  onTogglePin,
  onToggleHidden,
}: {
  agent: SidebarAgent;
  settingsHref?: string;
  canManageMarks: boolean;
  closeSheet: () => void;
  markPending: boolean;
  onTogglePin: (agent: SidebarAgent) => void;
  onToggleHidden: (agent: SidebarAgent) => void;
}) {
  const menuTooltip = useMenuTriggerTooltip();
  return (
    <DropdownMenu modal={false}>
      <Tooltip>
        <DropdownMenuTrigger asChild>
          <TooltipTrigger asChild {...menuTooltip.trigger}>
            <SidebarMenuAction
              showOnHover
              className={agentRowActionClassName}
              aria-label={`Actions for ${agent.name}`}
            >
              <EllipsisVertical className="size-4" />
            </SidebarMenuAction>
          </TooltipTrigger>
        </DropdownMenuTrigger>
        <TooltipContent>Actions</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        className="max-w-3xs"
        side="right"
        align="start"
        {...menuTooltip.content}
      >
        {settingsHref && (
          <DropdownMenuItem asChild>
            <Link href={settingsHref} onClick={closeSheet}>
              <Settings className="size-4" />
              Settings
            </Link>
          </DropdownMenuItem>
        )}
        {!canManageMarks ? null : agent.isHidden ? (
          <>
            <DropdownMenuItem
              disabled={markPending}
              onSelect={() => onToggleHidden(agent)}
            >
              <Eye className="size-4" />
              Unhide
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={markPending}
              onSelect={() => onTogglePin(agent)}
            >
              <Pin className="size-4" />
              Pin
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuItem
              disabled={markPending}
              onSelect={() => onTogglePin(agent)}
            >
              {agent.isPinned ? (
                <PinOff className="size-4" />
              ) : (
                <Pin className="size-4" />
              )}
              {agent.isPinned ? "Unpin" : "Pin"}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={markPending}
              onSelect={() => onToggleHidden(agent)}
            >
              <EyeOff className="size-4" />
              Hide
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AppSidebar() {
  const { orgId, workspaceId } = useParams<{
    orgId: string;
    workspaceId: string;
  }>();
  const backendUrl = useBackendUrl();
  const { actor, ownsWorkspace } = useAuth();
  const canManageShared = canManageSharedResource(actor, workspaceId);
  const canManageMarks = canPinAgent(ownsWorkspace);
  const isMobile = useIsMobile();
  const { setOpenMobile } = useSidebar();
  const closeSheet = () => setOpenMobile(false);

  const routes = workspaceRoutes(orgId, workspaceId);
  const scope = { orgId, workspaceId };
  const scopeKey = `${orgId}/${workspaceId}`;

  const {
    data: agentsData,
    error: agentsError,
    mutate: mutateAgents,
  } = useScopedSWR<AgentList>("agents", scope, {
    refreshInterval: (latest) => agentListPollIntervalMs(latest?.results ?? []),
  });

  const opener = useWorkspaceOpenAgent();
  const shownAgentId = useShownAgentId(scope);
  // why: the row lights on the click, while its Session loads
  const activeAgentId = opener?.openingAgentId ?? shownAgentId;

  const hasNoProviders = useHasNoProviders(scope);
  const canAddProvider = canManageOrgSharedResource(actor);

  const [filterState, setFilterState] = useState({
    scopeKey,
    query: "",
  });
  const filterQuery =
    filterState.scopeKey === scopeKey ? filterState.query : "";

  const [hiddenState, setHiddenState] = useState({
    scopeKey,
    open: false,
  });
  const hiddenOpen =
    hiddenState.scopeKey === scopeKey ? hiddenState.open : false;
  const marks = useOptimisticRows<SidebarAgent>();
  const togglePin = (agent: SidebarAgent) => {
    if (!backendUrl) return;
    const pinned = !agent.isPinned;
    void marks.run(
      agent.id,
      pinned ? { isPinned: true, isHidden: false } : { isPinned: false },
      () => pinAgent(backendUrl, scope, agent.id, pinned),
      mutateAgents,
    );
  };
  const toggleHidden = (agent: SidebarAgent) => {
    if (!backendUrl) return;
    const hidden = !agent.isHidden;
    void marks.run(
      agent.id,
      hidden ? { isHidden: true, isPinned: false } : { isHidden: false },
      () => hideAgent(backendUrl, scope, agent.id, hidden),
      mutateAgents,
    );
  };

  const showError = Boolean(agentsError && !agentsData);
  const agents = marks.apply(agentsData?.results ?? []);
  const visibleAgents = filterAgentsByName(agents, filterQuery);
  const hiddenAgents = sortByName(
    visibleAgents.filter((agent) => agent.isHidden),
  );
  const mainAgents = sortAgentsForSidebar(
    visibleAgents.filter((agent) => !agent.isHidden),
  );
  const allAgentsHidden =
    agents.length > 0 && agents.every((agent) => agent.isHidden);
  const hasFilter = filterQuery.trim().length > 0;
  const hiddenExpanded = hasFilter || hiddenOpen;

  const settingsHrefOf = (agent: SidebarAgent) =>
    agent.scope !== "organization"
      ? routes.agents.detail(agent.id)
      : canManageShared
        ? orgRoutes(orgId).settings.agentDetail(agent.id)
        : undefined;

  const renderAgent = (agent: SidebarAgent) => {
    const active = agent.id === activeAgentId;
    const settingsHref = settingsHrefOf(agent);
    const subAgents = resolveSubAgents(agent, agents);
    return (
      <SidebarMenuItem key={agent.id}>
        <SidebarMenuButton
          asChild
          isActive={active}
          // why: the replying ring grows past the row's edge
          className="grid h-auto grid-cols-[auto_minmax(0,1fr)] gap-y-0 overflow-visible py-1.5"
        >
          <Link
            href={routes.agents.sessions(agent.id)}
            // why: a click goes straight to the latest Session, so this route is rarely needed
            prefetch={false}
            onClick={closeSheet}
            onNavigate={(event) => {
              if (!opener) return;
              event.preventDefault();
              void opener.openAgent(agent.id);
            }}
            aria-current={active ? "page" : undefined}
          >
            <AgentAvatar
              agent={agent}
              className="size-8 shrink-0"
              decorative
              replying={agent.isRunning}
            />
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 flex-1 truncate">{agent.name}</span>
              {agent.isPinned && <PinnedMark />}
            </span>
            {subAgents.length > 0 && (
              <span className="relative col-start-2 -mt-2 pt-[5px] pl-3.5">
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 left-1 h-[13px] w-2 rounded-bl-xs border-b border-l border-muted-foreground/50"
                />
                <AgentAvatarGroup
                  label="Can delegate to"
                  agents={subAgents}
                  className="border-sidebar"
                />
              </span>
            )}
          </Link>
        </SidebarMenuButton>
        {(canManageMarks || settingsHref) && (
          <AgentRowMenu
            agent={agent}
            settingsHref={settingsHref}
            canManageMarks={canManageMarks}
            closeSheet={closeSheet}
            markPending={marks.isPending(agent.id)}
            onTogglePin={togglePin}
            onToggleHidden={toggleHidden}
          />
        )}
      </SidebarMenuItem>
    );
  };

  return (
    <Sidebar className="group-data-[state=expanded]:left-(--workspace-rail-width)">
      {isMobile && (
        <WorkspaceSheetNavigation
          orgId={orgId}
          workspaceId={workspaceId}
          onNavigate={closeSheet}
        />
      )}
      <nav aria-label="Agents" className="flex min-h-0 flex-1 flex-col">
        {!hasNoProviders && agents.length > 0 && (
          <SidebarHeader>
            <SearchInput
              value={filterQuery}
              onValueChange={(query) => setFilterState({ scopeKey, query })}
              aria-label="Filter agents"
              placeholder="Filter agents"
              className="w-full"
              inputClassName="h-8"
            />
          </SidebarHeader>
        )}
        {!hasNoProviders && !showError && !agentsData && (
          <SidebarHeader>
            <Skeleton className="h-8 w-full" />
          </SidebarHeader>
        )}
        <SidebarSeparator className="mx-0" />
        <div className="relative min-h-0 flex flex-1 flex-col overflow-hidden">
          <SidebarContent className="pb-16">
            {hasNoProviders ? (
              <div className="p-2">
                <ListState variant="empty">
                  {canAddProvider
                    ? "Add a provider to start a session."
                    : "Ask an organization admin to add a provider."}
                </ListState>
              </div>
            ) : showError ? (
              <div className="p-2">
                <ListError
                  error={agentsError}
                  subject="agents"
                  onRetry={() => void mutateAgents()}
                />
              </div>
            ) : !agentsData ? (
              <AgentsSkeleton />
            ) : agents.length === 0 ? (
              <div className="p-2">
                <ListState
                  variant="empty"
                  action={
                    ownsWorkspace && (
                      <Button variant="outline" size="sm" asChild>
                        <Link href={routes.agents.create} onClick={closeSheet}>
                          Create your first agent
                        </Link>
                      </Button>
                    )
                  }
                >
                  No agents yet.
                </ListState>
              </div>
            ) : visibleAgents.length === 0 ? (
              <div className="p-2">
                <ListState variant="empty">No agents match.</ListState>
              </div>
            ) : (
              <>
                {allAgentsHidden ? (
                  <div className="p-2">
                    <ListState variant="empty">
                      All agents are hidden.
                    </ListState>
                  </div>
                ) : (
                  mainAgents.length > 0 && (
                    <SidebarGroup role="group" aria-label="Agents">
                      <SidebarGroupContent>
                        <SidebarMenu>{mainAgents.map(renderAgent)}</SidebarMenu>
                      </SidebarGroupContent>
                    </SidebarGroup>
                  )
                )}
                {hiddenAgents.length > 0 && (
                  <Collapsible
                    open={hiddenExpanded}
                    onOpenChange={(open) => {
                      if (!hasFilter) setHiddenState({ scopeKey, open });
                    }}
                  >
                    <SidebarGroup role="group" aria-label="Hidden">
                      <SidebarGroupLabel asChild>
                        <CollapsibleTrigger className="group w-full">
                          <ChevronRight className="size-4 shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-90" />
                          <span>Hidden</span>
                        </CollapsibleTrigger>
                      </SidebarGroupLabel>
                      <CollapsibleContent>
                        <SidebarGroupContent>
                          <SidebarMenu>
                            {hiddenAgents.map(renderAgent)}
                          </SidebarMenu>
                        </SidebarGroupContent>
                      </CollapsibleContent>
                    </SidebarGroup>
                  </Collapsible>
                )}
              </>
            )}
          </SidebarContent>
          <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-16 bg-gradient-to-t from-sidebar to-transparent" />
        </div>
      </nav>
    </Sidebar>
  );
}
