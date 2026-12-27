"use client";

import Link from "next/link";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import type { AgentResponse, AgentSession } from "@platypus/schemas";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { useOpenAgent } from "@/hooks/use-open-agent";
import { canManageSharedResource, canPinAgent } from "@/lib/authorization";
import { useCanConfigureWorkspaceResource } from "@/hooks/use-can-configure-workspace-resource";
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
import { Button } from "@/components/ui/button";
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
  Loader2,
  Pin,
  PinOff,
  Settings,
} from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { activeAgentSessionIdFromPathname } from "@/lib/agent-session-list-poll";
import {
  agentListPollIntervalMs,
  filterAgentsByName,
  sortAgentsForSidebar,
} from "@/lib/agent-sidebar";
import { activeAgentIdFromPath } from "@/lib/active-agent";
import { splitPinned } from "@/lib/pinned-agents";
import { pinAgent } from "@/lib/pin";
import { hideAgent } from "@/lib/hide";
import { orgRoutes, workspaceRoutes } from "@/lib/routes";
import { optionalFetcher, sortByName } from "@/lib/utils";
import { WorkspaceSheetNavigation } from "@/components/workspace-sheet-navigation";
import type { Serialized } from "@/lib/api-write";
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
        <SidebarGroupLabel>
          <Skeleton className="h-3 w-16" />
        </SidebarGroupLabel>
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

export function AppSidebar() {
  const { orgId, workspaceId } = useParams<{
    orgId: string;
    workspaceId: string;
  }>();
  const pathname = usePathname();
  const searchParams = useSearchParams();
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

  const activeSessionId = activeAgentSessionIdFromPathname(
    pathname,
    orgId,
    workspaceId,
  );
  // why: shares the Session screen's SWR key, so the active row survives ?agentId being stripped
  const { data: activeSessionData } = useScopedSWR<AgentSession | null>(
    activeSessionId ? `sessions/${activeSessionId}` : "",
    activeSessionId ? scope : null,
    { fetcher: optionalFetcher },
  );
  const searchAgentId = searchParams.get("agentId");
  const { openAgent, openingAgentId } = useOpenAgent(scope);
  const shownAgentId = activeAgentIdFromPath({
    pathname,
    orgId,
    workspaceId,
    searchAgentId,
    sessionAgentId: activeSessionData?.agentId,
  });
  // why: the row lights on the click, while its Session loads behind the open one
  const activeAgentId = openingAgentId ?? shownAgentId;

  const hasNoProviders = useHasNoProviders(scope);
  const canAddProvider = useCanConfigureWorkspaceResource("provider");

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
  const { pinned: pinnedAgents, unpinned: unpinnedAgents } =
    splitPinned(mainAgents);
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
    return (
      <SidebarMenuItem key={agent.id}>
        <SidebarMenuButton asChild isActive={active} className="h-11">
          <Link
            href={routes.agents.sessions(agent.id)}
            // why: a click goes straight to the latest Session, so this route is rarely needed
            prefetch={false}
            onClick={closeSheet}
            onNavigate={(event) => {
              event.preventDefault();
              void openAgent(agent.id);
            }}
            aria-current={active ? "page" : undefined}
          >
            <AgentAvatar agent={agent} className="size-8 shrink-0" decorative />
            <span className="min-w-0 flex-1 truncate">{agent.name}</span>
            {agent.isRunning && (
              <Loader2
                role="img"
                aria-label="Replying"
                className="size-3 shrink-0 animate-spin text-muted-foreground"
              />
            )}
          </Link>
        </SidebarMenuButton>
        {(canManageMarks || settingsHref) && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <SidebarMenuAction
                showOnHover
                className={agentRowActionClassName}
                aria-label={`Actions for ${agent.name}`}
              >
                <EllipsisVertical className="size-4" />
              </SidebarMenuAction>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              className="max-w-3xs"
              side="right"
              align="start"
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
                    disabled={marks.isPending(agent.id)}
                    onSelect={() => toggleHidden(agent)}
                  >
                    <Eye className="size-4" />
                    Unhide
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={marks.isPending(agent.id)}
                    onSelect={() => togglePin(agent)}
                  >
                    <Pin className="size-4" />
                    Pin
                  </DropdownMenuItem>
                </>
              ) : (
                <>
                  <DropdownMenuItem
                    disabled={marks.isPending(agent.id)}
                    onSelect={() => togglePin(agent)}
                  >
                    {agent.isPinned ? (
                      <PinOff className="size-4" />
                    ) : (
                      <Pin className="size-4" />
                    )}
                    {agent.isPinned ? "Unpin" : "Pin"}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={marks.isPending(agent.id)}
                    onSelect={() => toggleHidden(agent)}
                  >
                    <EyeOff className="size-4" />
                    Hide
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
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
                        <Link href={routes.root} onClick={closeSheet}>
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
                  <>
                    {pinnedAgents.length > 0 && (
                      <SidebarGroup role="group" aria-label="Pinned">
                        <SidebarGroupLabel>Pinned</SidebarGroupLabel>
                        <SidebarGroupContent>
                          <SidebarMenu>
                            {pinnedAgents.map(renderAgent)}
                          </SidebarMenu>
                        </SidebarGroupContent>
                      </SidebarGroup>
                    )}
                    {unpinnedAgents.length > 0 && (
                      <SidebarGroup role="group" aria-label="Agents">
                        <SidebarGroupLabel>Agents</SidebarGroupLabel>
                        <SidebarGroupContent>
                          <SidebarMenu>
                            {unpinnedAgents.map(renderAgent)}
                          </SidebarMenu>
                        </SidebarGroupContent>
                      </SidebarGroup>
                    )}
                  </>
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
