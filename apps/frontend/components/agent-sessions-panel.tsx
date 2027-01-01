"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import {
  Bot,
  Loader2,
  MessageSquare,
  Network,
  XIcon,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { AgentSessionListItem } from "@platypus/schemas";
import { useAuth } from "@/components/auth-provider";
import { AgentSessionDeleteDialog } from "@/components/agent-session-delete-dialog";
import { SessionRenameDialog } from "@/components/session-rename-dialog";
import {
  AgentSessionRow,
  type SessionListRow,
} from "@/components/agent-session-row";
import { LoadingRegion, SkeletonLine } from "@/components/list-skeletons";
import { ListError, ListState } from "@/components/list-state";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { IconAction } from "@/components/icon-action";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AGENT_SESSION_PAGE_SIZE,
  useAgentSessionPages,
} from "@/hooks/use-agent-session-pages";
import { useAgentSessionDeleteFlow } from "@/hooks/use-agent-session-delete-flow";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import {
  agentSessionLabel,
  groupAgentSessionsByDate,
} from "@/lib/agent-session-label";
import { AGENT_SESSION_LIST_POLL_INTERVAL_MS } from "@/lib/agent-session-list-poll";
import { agentSessionListEntity, type Scope } from "@/lib/api-write";
import { canChangeAgentSession } from "@/lib/authorization";
import { withSessionsTray, workspaceRoutes } from "@/lib/routes";

const PAGE_SIZE = AGENT_SESSION_PAGE_SIZE;

type SessionList = { results: AgentSessionListItem[]; totalCount: number };
type TrayTab = "sessions" | "automated";
type AutomatedFilterKind = "automated" | "trigger_run" | "delegated" | "a2a";
const AUTOMATED_FILTERS = [
  {
    value: "all",
    label: "All",
    icon: null,
    kind: "automated",
    empty: "No automated sessions yet.",
  },
  {
    value: "trigger_run",
    label: "Trigger runs",
    icon: Zap,
    kind: "trigger_run",
    empty: "No trigger runs yet.",
  },
  {
    value: "delegated",
    label: "Delegated tasks",
    icon: Bot,
    kind: "delegated",
    empty: "No other agent has delegated a task to this one yet.",
  },
  {
    value: "a2a",
    label: "A2A",
    icon: Network,
    kind: "a2a",
    empty: "No A2A sessions yet.",
  },
] as const satisfies readonly {
  value: string;
  label: string;
  icon: LucideIcon | null;
  kind: AutomatedFilterKind;
  empty: string;
}[];
type AutomatedFilter = (typeof AUTOMATED_FILTERS)[number]["value"];

// why: opening a Session remounts the view, so these outlive it to keep the button and the tray still
const lastCountByAgent = new Map<string, number>();
const scrollTopByAgentTab = new Map<string, number>();
const chosenTabByAgent = new Map<string, TrayTab>();
const chosenFilterByAgent = new Map<string, AutomatedFilter>();
function scrollKeyOf(agentId: string, tab: TrayTab) {
  return `${agentId}:${tab}`;
}

function filterConfigOf(filter: AutomatedFilter) {
  return (
    AUTOMATED_FILTERS.find((candidate) => candidate.value === filter) ??
    AUTOMATED_FILTERS[0]
  );
}

function trayTabFor({
  chosenTab,
  openSessionIsAutomated,
  agentSessionId,
  automatedSessions,
}: {
  chosenTab: TrayTab | null;
  openSessionIsAutomated: boolean;
  agentSessionId: string;
  automatedSessions: readonly SessionListRow[];
}): TrayTab {
  if (chosenTab) return chosenTab;
  const openIsAutomated =
    openSessionIsAutomated ||
    automatedSessions.some((session) => session.id === agentSessionId);
  return openIsAutomated ? "automated" : "sessions";
}

function TabCount({ count }: { count: number | undefined }) {
  if (count === undefined) return null;
  return (
    <span className="ml-1.5 text-muted-foreground tabular-nums">{count}</span>
  );
}

function useRunningSessions(agentId: string | undefined, scope: Scope) {
  return useScopedSWR<SessionList>(
    agentSessionListEntity({
      agentId,
      kind: "interactive",
      status: "running",
      limit: 100,
    }),
    agentId ? scope : null,
    {
      refreshInterval: (latest) =>
        latest?.results.length ? AGENT_SESSION_LIST_POLL_INTERVAL_MS : 0,
    },
  );
}

function useRefreshOnChange(value: unknown, refresh: () => void) {
  const previous = useRef(value);
  useEffect(() => {
    if (previous.current === value) return;
    previous.current = value;
    refresh();
  });
}

export function AgentSessionsButton({
  scope,
  agentId,
  agentSessionId,
  turnInFlight,
  pressed,
  onClick,
}: {
  scope: Scope;
  agentId?: string;
  agentSessionId: string;
  turnInFlight: boolean;
  pressed: boolean;
  onClick: () => void;
}) {
  const agentKey = agentId
    ? `${scope.orgId}/${scope.workspaceId}/${agentId}`
    : null;
  const { data: counted, mutate: mutateCount } = useScopedSWR<SessionList>(
    agentSessionListEntity({ agentId, kind: "interactive", limit: 1 }),
    agentId ? scope : null,
  );
  const { data: running, mutate: mutateRunning } = useRunningSessions(
    agentId,
    scope,
  );
  useRefreshOnChange(turnInFlight, () => {
    void mutateCount();
    void mutateRunning();
  });

  const loadedCount = counted?.totalCount;
  useEffect(() => {
    if (loadedCount !== undefined && agentKey)
      lastCountByAgent.set(agentKey, loadedCount);
  }, [agentKey, loadedCount]);
  useEffect(() => {
    if (!pressed && agentId) {
      chosenTabByAgent.delete(agentId);
      chosenFilterByAgent.delete(agentId);
    }
  }, [pressed, agentId]);
  const count =
    loadedCount ?? (agentKey ? lastCountByAgent.get(agentKey) : undefined);
  const othersReplying = running?.results.some(
    (session) => session.id !== agentSessionId,
  );

  const label = "Sessions with this agent";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="size-7 p-0! aria-pressed:bg-accent aria-pressed:text-accent-foreground dark:aria-pressed:hover:bg-accent lg:w-auto lg:px-2.5!"
          aria-pressed={pressed}
          aria-label={count === undefined ? label : `${label}, ${count}`}
          disabled={!agentId}
          onClick={onClick}
        >
          {othersReplying ? (
            <Loader2
              data-testid="agent-sessions-spinner"
              className="animate-spin text-muted-foreground"
              aria-hidden="true"
            />
          ) : (
            <MessageSquare aria-hidden="true" />
          )}
          {count !== undefined && (
            <span className="hidden lg:inline">{count}</span>
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function AgentSessionsPanel({
  scope,
  agentId,
  agentSessionId,
  isNewSession,
  turnInFlight,
  openSessionIsAutomated = false,
  canRename = true,
  onClose,
}: {
  scope: Scope & { workspaceId: string };
  agentId: string;
  agentSessionId: string;
  isNewSession: boolean;
  turnInFlight: boolean;
  openSessionIsAutomated?: boolean;
  canRename?: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const { ownsWorkspace } = useAuth();
  const canDelete = canChangeAgentSession(ownsWorkspace);
  const canRenameSessions = canRename && canChangeAgentSession(ownsWorkspace);
  const [renameTarget, setRenameTarget] = useState<SessionListRow | null>(null);
  const routes = workspaceRoutes(scope.orgId, scope.workspaceId);
  const [chosenTab, setChosenTab] = useState<TrayTab | null>(
    () => chosenTabByAgent.get(agentId) ?? null,
  );
  const [automatedFilter, setAutomatedFilter] = useState<AutomatedFilter>(
    () => chosenFilterByAgent.get(agentId) ?? "all",
  );
  const filterConfig = filterConfigOf(automatedFilter);

  const { data: running } = useRunningSessions(agentId, scope);
  const { data: automatedCount, mutate: mutateAutomatedCount } =
    useScopedSWR<SessionList>(
      agentSessionListEntity({ agentId, kind: "automated", limit: 1 }),
      scope,
    );
  const sessionsPaging = useAgentSessionPages({
    scope,
    params: { agentId, kind: "interactive" },
    pageSize: PAGE_SIZE,
  });
  const automatedPaging = useAgentSessionPages({
    scope,
    params: { agentId, kind: filterConfig.kind },
    pageSize: PAGE_SIZE,
    onSuccess: () => {
      void mutateAutomatedCount();
    },
    refreshInterval: (latest) => {
      const automatedSessions = latest?.flatMap((page) => page.results) ?? [];
      const activeTab = trayTabFor({
        chosenTab,
        openSessionIsAutomated,
        agentSessionId,
        automatedSessions,
      });
      return activeTab === "automated" &&
        automatedSessions.some((session) => session.status === "running")
        ? AGENT_SESSION_LIST_POLL_INTERVAL_MS
        : 0;
    },
  });

  const activeTab = trayTabFor({
    chosenTab,
    openSessionIsAutomated,
    agentSessionId,
    automatedSessions: automatedPaging.results,
  });

  // why: a global refresh skips infinite lists, so this one follows the turn and the running Sessions itself
  const runningIds = running?.results.map((session) => session.id).join();
  useRefreshOnChange(
    `${turnInFlight}|${runningIds ?? ""}`,
    () => void sessionsPaging.mutate(),
  );

  const lastSelectedTab = useRef<TrayTab | null>(null);
  const selectTab = (tab: TrayTab) => {
    if (lastSelectedTab.current === tab) return;
    lastSelectedTab.current = tab;
    setChosenTab(tab);
    chosenTabByAgent.set(agentId, tab);
    if (tab === "automated") void automatedPaging.mutate();
  };
  const selectFilter = (filter: AutomatedFilter) => {
    if (filter === automatedFilter) return;
    setAutomatedFilter(filter);
    chosenFilterByAgent.set(agentId, filter);
    setChosenTab("automated");
    chosenTabByAgent.set(agentId, "automated");
  };

  const deleteFlow = useAgentSessionDeleteFlow({
    scope,
    refreshLists: () => [sessionsPaging.mutate(), automatedPaging.mutate()],
    onDeleted: (session) => {
      if (session.id !== agentSessionId) return;
      router.push(withSessionsTray(routes.agents.sessions(agentId), agentId));
    },
  });

  const replying = running?.results ?? [];
  // why: pages are read by offset, so a Session that moves up mid-read can appear in two of them
  const seen = new Set(replying.map((session) => session.id));
  const recent = sessionsPaging.results.filter(
    ({ id }) => !seen.has(id) && Boolean(seen.add(id)),
  );

  const activePaging =
    activeTab === "automated" ? automatedPaging : sessionsPaging;
  const listRef = useRef<HTMLDivElement>(null);
  const scrollKey = scrollKeyOf(agentId, activeTab);
  const activeLoaded = activePaging.loaded;
  useLayoutEffect(() => {
    if (activeLoaded && listRef.current)
      listRef.current.scrollTop = scrollTopByAgentTab.get(scrollKey) ?? 0;
  }, [activeLoaded, scrollKey]);

  const { isLoadingMore: activeIsLoadingMore, setSize: activeSetSize } =
    activePaging;
  // why: a tab's content mounts after the switch, so the effect must follow the button, not the tab
  const [loadMoreElement, setLoadMoreElement] =
    useState<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!loadMoreElement || activeIsLoadingMore) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void activeSetSize((current) => current + 1);
      },
      { root: listRef.current, rootMargin: "200px" },
    );
    observer.observe(loadMoreElement);
    return () => observer.disconnect();
  }, [loadMoreElement, activeIsLoadingMore, activeSetSize]);

  const list = (label: string, sessions: SessionListRow[]) => (
    <div key={label}>
      <h3 className="mb-2 px-2 text-muted-foreground text-xs font-medium uppercase">
        {label}
      </h3>
      <ul aria-label={label} className="flex flex-col gap-0.5">
        {sessions.map((session) => (
          <AgentSessionRow
            key={session.id}
            session={session}
            href={routes.sessions.detail(session.id)}
            current={session.id === agentSessionId}
            trayAgentId={agentId}
            counterpart={
              session.delegatedBy
                ? `from ${session.delegatedBy.agentName}`
                : undefined
            }
            showStateLabel={activeTab === "automated"}
            canDelete={canDelete}
            onDelete={deleteFlow.request}
            canRename={activeTab === "sessions" && canRenameSessions}
            onRename={setRenameTarget}
          />
        ))}
      </ul>
    </div>
  );

  const listsByDate = (sessions: SessionListRow[]) =>
    Array.from(groupAgentSessionsByDate(sessions), ([date, group]) =>
      list(date, group),
    );

  const loadMoreButton = (paging: typeof sessionsPaging) =>
    paging.hasMore ? (
      <Button
        ref={setLoadMoreElement}
        variant="ghost"
        size="sm"
        className="self-center"
        disabled={paging.isLoadingMore}
        onClick={() => void paging.setSize((current) => current + 1)}
      >
        Load more
      </Button>
    ) : null;

  const pagedContent = (
    paging: typeof sessionsPaging,
    { subject, loadingLabel }: { subject: string; loadingLabel: string },
    content: ReactNode,
  ) =>
    !paging.loaded && paging.error ? (
      <ListError
        error={paging.error}
        subject={subject}
        onRetry={() => void paging.mutate()}
      />
    ) : !paging.loaded ? (
      <LoadingRegion
        label={loadingLabel}
        className="flex flex-col gap-0.5 px-2"
      >
        <SkeletonLine lineClassName="mb-1.5 h-4" className="h-3 w-24" />
        {Array.from({ length: 6 }, (_, index) => (
          <SkeletonLine key={index} lineClassName="h-9" className="w-48" />
        ))}
      </LoadingRegion>
    ) : (
      content
    );

  const sessionsContent = pagedContent(
    sessionsPaging,
    { subject: "sessions", loadingLabel: "Loading sessions" },
    <div className="flex flex-col gap-6">
      {isNewSession && (
        <p
          aria-current="page"
          className="flex h-9 shrink-0 items-center rounded-md bg-accent px-2 text-sm font-medium"
        >
          New session
        </p>
      )}
      {replying.length > 0 && list("Replying now", replying)}
      {listsByDate(recent)}
      {!isNewSession && !replying.length && !recent.length && (
        <ListState variant="empty">No sessions yet.</ListState>
      )}
      {loadMoreButton(sessionsPaging)}
    </div>,
  );

  const automatedContent = (
    <div className="flex flex-col gap-4">
      <div
        role="group"
        aria-label="Filter automated sessions"
        className="flex flex-wrap gap-1 px-2"
      >
        {AUTOMATED_FILTERS.map(({ value, label, icon: Icon }) => {
          const selected = automatedFilter === value;
          return (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={selected ? "secondary" : "ghost"}
              aria-pressed={selected}
              className="h-7 gap-1 px-2 text-xs has-[>svg]:px-2"
              onClick={() => selectFilter(value)}
            >
              {Icon && <Icon className="size-3" />}
              {label}
            </Button>
          );
        })}
      </div>
      {pagedContent(
        automatedPaging,
        {
          subject: "automated sessions",
          loadingLabel: "Loading automated sessions",
        },
        <div className="flex flex-col gap-6">
          {automatedPaging.results.length === 0 && (
            <ListState variant="empty">{filterConfig.empty}</ListState>
          )}
          {listsByDate(automatedPaging.results)}
          {loadMoreButton(automatedPaging)}
        </div>,
      )}
    </div>
  );

  const header = (tabs: ReactNode) => (
    <div className="flex flex-col gap-3 border-b px-4 py-3">
      <div className="flex items-center justify-between">
        <h2 className="font-medium text-sm">Sessions with this agent</h2>
        <IconAction label="Close sessions panel" onClick={onClose}>
          <XIcon />
        </IconAction>
      </div>
      {tabs}
    </div>
  );

  const body = (content: ReactNode) => (
    <div
      ref={listRef}
      data-testid="agent-sessions-scroll"
      className="flex-1 overflow-y-auto p-2 pt-4"
      onScroll={(event) =>
        scrollTopByAgentTab.set(scrollKey, event.currentTarget.scrollTop)
      }
    >
      {content}
    </div>
  );

  return (
    <section
      aria-label="Agent sessions"
      className="flex size-full flex-col overflow-hidden"
    >
      <Tabs
        value={activeTab}
        onValueChange={(value) => selectTab(value as TrayTab)}
        className="flex min-h-0 flex-1 flex-col"
      >
        {header(
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="sessions">
              Sessions <TabCount count={sessionsPaging.totalCount} />
            </TabsTrigger>
            <TabsTrigger value="automated">
              Automated <TabCount count={automatedCount?.totalCount} />
            </TabsTrigger>
          </TabsList>,
        )}
        {body(
          <>
            <TabsContent value="sessions" className="mt-0">
              {sessionsContent}
            </TabsContent>
            <TabsContent value="automated" className="mt-0">
              {automatedContent}
            </TabsContent>
          </>,
        )}
      </Tabs>
      {renameTarget && (
        <SessionRenameDialog
          session={renameTarget}
          scope={scope}
          open
          onOpenChange={(open) => {
            if (!open) setRenameTarget(null);
          }}
          onRenamed={() => {
            void sessionsPaging.mutate();
            void automatedPaging.mutate();
          }}
        />
      )}
      <AgentSessionDeleteDialog
        scope={scope}
        agentSessionId={deleteFlow.target?.id}
        name={
          deleteFlow.target ? agentSessionLabel(deleteFlow.target) : undefined
        }
        {...deleteFlow.dialogProps}
      />
    </section>
  );
}
