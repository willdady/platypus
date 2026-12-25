"use client";

import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useSWRConfig } from "swr";
import {
  agentSessionListEntity,
  matchesCollection,
  writeEntity,
  type Serialized,
} from "@/lib/api-write";
import type { AgentSessionListItem } from "@platypus/schemas";
import { agentSessionLabel } from "@/lib/agent-session-label";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { canChangeAgentSession } from "@/lib/authorization";
import { useCanConfigureWorkspaceResource } from "@/hooks/use-can-configure-workspace-resource";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { useDeleteFlow } from "@/hooks/use-delete-flow";
import { useHasNoProviders } from "@/hooks/use-has-no-providers";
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
  SidebarMenuSkeleton,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadingRegion } from "@/components/list-skeletons";
import { ListError } from "@/components/list-state";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useState, useRef } from "react";
import {
  BotMessageSquare,
  EllipsisVertical,
  Trash2,
  ClockFading,
  CalendarDays,
  Loader2,
  Network,
} from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  activeAgentSessionIdFromPathname,
  agentSessionListPoll,
  type WatchedAgentSession,
} from "@/lib/agent-session-list-poll";
import { workspaceRoutes } from "@/lib/routes";
import { WorkspaceSheetNavigation } from "@/components/workspace-sheet-navigation";

export function AppSidebar() {
  const { orgId, workspaceId } = useParams<{
    orgId: string;
    workspaceId: string;
  }>();
  const backendUrl = useBackendUrl();
  const { ownsWorkspace } = useAuth();
  const canChange = canChangeAgentSession(ownsWorkspace);
  const isMobile = useIsMobile();
  const { setOpenMobile } = useSidebar();
  const closeSheet = () => setOpenMobile(false);

  const routes = workspaceRoutes(orgId, workspaceId);
  const scope = { orgId, workspaceId };

  const pathname = usePathname();
  const router = useRouter();

  const { mutate } = useSWRConfig();

  const activeAgentSessionId = activeAgentSessionIdFromPathname(
    pathname,
    orgId,
    workspaceId,
  );
  const watchedAgentSessionsRef = useRef<WatchedAgentSession[]>([]);

  const revalidateAgentSessionList = () =>
    mutate((key: unknown) =>
      matchesCollection(key, backendUrl, agentSessionListEntity(), scope),
    );

  const {
    data: agentSessionData,
    error: agentSessionListError,
    isLoading: isAgentSessionListLoading,
  } = useScopedSWR<{
    results: AgentSessionListItem[];
  }>(agentSessionListEntity({ limit: 100 }), scope, {
    // why: SWR arms this on every render and fetch, which is when the watched set changes
    refreshInterval: (latest) => {
      const { watched, intervalMs } = agentSessionListPoll({
        watched: watchedAgentSessionsRef.current,
        listed: latest?.results,
        activeAgentSessionId,
        now: Date.now(),
      });
      watchedAgentSessionsRef.current = watched;
      return intervalMs;
    },
  });

  const hasNoProviders = useHasNoProviders(scope);
  const canAddProvider = useCanConfigureWorkspaceResource("provider");

  const agentSessionListScopeKey = `${orgId}/${workspaceId}`;
  const [settledAgentSessionList, setSettledAgentSessionList] = useState<{
    scopeKey: string;
    data: { results: Serialized<AgentSessionListItem>[] };
  } | null>(null);
  if (agentSessionData && settledAgentSessionList?.data !== agentSessionData) {
    setSettledAgentSessionList({
      scopeKey: agentSessionListScopeKey,
      data: agentSessionData,
    });
  }
  // why: only a failure with no data for the current query replaces the list
  const showAgentSessionListError = Boolean(
    agentSessionListError && !agentSessionData,
  );
  const shownAgentSessionList =
    !showAgentSessionListError &&
    settledAgentSessionList?.scopeKey === agentSessionListScopeKey
      ? settledAgentSessionList
      : null;

  const agentSessions = shownAgentSessionList?.data.results ?? [];

  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const activityOf = (agentSession: Serialized<AgentSessionListItem>) =>
    new Date(agentSession.lastActiveAt ?? agentSession.createdAt);
  const last7Days = agentSessions.filter(
    (agentSession) => activityOf(agentSession) >= sevenDaysAgo,
  );
  const other = agentSessions.filter(
    (agentSession) => activityOf(agentSession) < sevenDaysAgo,
  );

  const hasRecent = last7Days.length > 0;

  const agentSessionGroups = [
    ...(hasRecent
      ? [
          {
            label: "Last 7 days",
            agentSessions: last7Days,
            icon: ClockFading,
          },
        ]
      : []),
    {
      label: hasRecent ? "Other" : "Sessions",
      agentSessions: hasRecent ? other : agentSessions,
      icon: CalendarDays,
    },
  ].filter((group) => group.agentSessions.length > 0);

  const agentSessionDelete = useDeleteFlow<Serialized<AgentSessionListItem>>({
    delete: (agentSession) =>
      writeEntity(backendUrl, "sessions", scope, { id: agentSession.id }),
    mutate: revalidateAgentSessionList,
    onSuccess: (agentSession) => {
      if (pathname.startsWith(routes.sessions.detail(agentSession.id))) {
        router.push(
          agentSession.agentId
            ? routes.sessions.forAgent(agentSession.agentId)
            : routes.sessions.root,
        );
      }
    },
  });

  return (
    <>
      <Sidebar className="group-data-[state=expanded]:left-(--workspace-rail-width)">
        {isMobile && (
          <WorkspaceSheetNavigation
            orgId={orgId}
            workspaceId={workspaceId}
            onNavigate={closeSheet}
          />
        )}
        <nav aria-label="Sessions" className="flex min-h-0 flex-1 flex-col">
          <SidebarHeader>
            <SidebarMenu>
              <SidebarMenuItem>
                {hasNoProviders ? (
                  // why: a disabled button fires no pointer or focus events, so the span opens it
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span
                        tabIndex={0}
                        data-testid="new-agent-session-hint"
                        className="block"
                      >
                        <Button disabled className="w-full">
                          <BotMessageSquare /> New session
                        </Button>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      {canAddProvider
                        ? "Add a provider to start a session"
                        : "Ask an organization admin to add a provider"}
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  <Button asChild className="w-full">
                    <Link href={routes.sessions.root} onClick={closeSheet}>
                      <BotMessageSquare /> New session
                    </Link>
                  </Button>
                )}
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarHeader>
          <SidebarSeparator className="mx-0" />
          <div className="relative min-h-0 flex flex-col flex-1 overflow-hidden">
            <SidebarContent className="pb-16">
              {showAgentSessionListError && (
                <div className="p-2">
                  <ListError
                    error={agentSessionListError}
                    subject="sessions"
                    onRetry={() => void revalidateAgentSessionList()}
                  />
                </div>
              )}
              {!showAgentSessionListError &&
                !shownAgentSessionList &&
                isAgentSessionListLoading && <AgentSessionHistorySkeleton />}
              {agentSessionGroups.map((group) => (
                <SidebarGroup key={group.label}>
                  <SidebarGroupLabel>
                    <group.icon className="mr-2 size-4" />
                    {group.label}
                  </SidebarGroupLabel>
                  <SidebarGroupContent>
                    <SidebarMenu>
                      {group.agentSessions.map((agentSession) => {
                        const label = agentSessionLabel(agentSession);
                        const a2aClient =
                          agentSession.a2aClientName !== undefined
                            ? (agentSession.a2aClientName ?? "A2A client")
                            : null;
                        return (
                          <SidebarMenuItem key={agentSession.id}>
                            <div className="flex items-center justify-between w-full">
                              <SidebarMenuButton
                                asChild
                                isActive={pathname.startsWith(
                                  routes.sessions.detail(agentSession.id),
                                )}
                              >
                                <Link
                                  href={routes.sessions.detail(agentSession.id)}
                                  onClick={closeSheet}
                                >
                                  {agentSession.status === "running" && (
                                    <Loader2
                                      className="size-3 shrink-0 animate-spin text-muted-foreground"
                                      aria-label="Run in progress"
                                    />
                                  )}
                                  {a2aClient && (
                                    <Network
                                      className="size-3 shrink-0 text-muted-foreground"
                                      role="img"
                                      aria-label={`Over A2A from ${a2aClient}`}
                                    >
                                      <title>{`Over A2A from ${a2aClient}`}</title>
                                    </Network>
                                  )}
                                  <p className="truncate">{label}</p>
                                </Link>
                              </SidebarMenuButton>
                              {canChange && (
                                <DropdownMenu modal={false}>
                                  <DropdownMenuTrigger asChild>
                                    <SidebarMenuAction
                                      className="text-muted-foreground"
                                      aria-label={`Actions for ${label}`}
                                    >
                                      <EllipsisVertical className="size-4" />
                                    </SidebarMenuAction>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent
                                    className="max-w-3xs"
                                    side="right"
                                    align="start"
                                  >
                                    <DropdownMenuItem
                                      variant="destructive"
                                      onSelect={() =>
                                        agentSessionDelete.request(agentSession)
                                      }
                                    >
                                      <Trash2 className="size-4" /> Delete
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              )}
                            </div>
                          </SidebarMenuItem>
                        );
                      })}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              ))}
            </SidebarContent>
            <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-16 bg-gradient-to-t from-sidebar to-transparent" />
          </div>
        </nav>
      </Sidebar>

      <DeleteConfirmDialog
        noun="session"
        name={
          agentSessionDelete.target
            ? agentSessionLabel(agentSessionDelete.target)
            : undefined
        }
        consequence="Its files are deleted too. Artifacts it created are kept."
        {...agentSessionDelete.dialogProps}
      />
    </>
  );
}

function AgentSessionHistorySkeleton() {
  return (
    <LoadingRegion label="Loading sessions">
      <SidebarGroup>
        <SidebarGroupLabel>
          <Skeleton className="mr-2 size-4" />
          <Skeleton className="h-3 w-20" />
        </SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            {Array.from({ length: 5 }, (_, i) => (
              <SidebarMenuItem key={i}>
                <SidebarMenuSkeleton />
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </LoadingRegion>
  );
}
