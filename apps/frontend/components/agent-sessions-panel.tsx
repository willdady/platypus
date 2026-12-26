"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { useSWRConfig } from "swr";
import { Loader2, MessageSquare, XIcon } from "lucide-react";
import type { AgentSessionListItem } from "@platypus/schemas";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { AgentSessionDeleteDialog } from "@/components/agent-session-delete-dialog";
import {
  AgentSessionRow,
  type SessionListRow,
} from "@/components/agent-session-row";
import { LoadingRegion, SkeletonLine } from "@/components/list-skeletons";
import { ListError, ListState } from "@/components/list-state";
import { SessionsTrayLink } from "@/components/sessions-tray-link";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAgentSessionPages } from "@/hooks/use-agent-session-pages";
import { useDeleteFlow } from "@/hooks/use-delete-flow";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { agentListsAndSessionListsMatcher } from "@/lib/agent-scope-refresh";
import { deleteAgentSession } from "@/lib/agent-session-delete";
import { agentSessionLabel } from "@/lib/agent-session-label";
import { AGENT_SESSION_LIST_POLL_INTERVAL_MS } from "@/lib/agent-session-list-poll";
import { agentSessionListEntity, type Scope } from "@/lib/api-write";
import { canChangeAgentSession } from "@/lib/authorization";
import { withSessionsTray, workspaceRoutes } from "@/lib/routes";

export { SessionsTrayLink };

const PAGE_SIZE = 30;
const MAX_SHOWN_COUNT = 99;

type SessionList = { results: AgentSessionListItem[]; totalCount: number };
type TrayTab = "sessions" | "delegated";

// why: opening a Session remounts the view, so these outlive it to keep the button and the tray still
const lastCountByWorkspace = new Map<string, number>();
const scrollTopByAgent = new Map<string, number>();

function useRunningSessions(agentId: string | undefined, scope: Scope) {
  return useScopedSWR<SessionList>(
    agentSessionListEntity({ agentId, status: "running", limit: 100 }),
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
  const workspaceKey = `${scope.orgId}/${scope.workspaceId}`;
  const { data: counted, mutate: mutateCount } = useScopedSWR<SessionList>(
    agentSessionListEntity({ agentId, limit: 1 }),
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
    if (loadedCount !== undefined)
      lastCountByWorkspace.set(workspaceKey, loadedCount);
  }, [loadedCount, workspaceKey]);
  const count = loadedCount ?? lastCountByWorkspace.get(workspaceKey) ?? 0;
  const othersReplying = running?.results.some(
    (session) => session.id !== agentSessionId,
  );

  return (
    <Button
      variant="ghost"
      size="sm"
      className="size-7 p-0! aria-pressed:bg-accent aria-pressed:text-accent-foreground dark:aria-pressed:hover:bg-accent lg:w-auto lg:px-2.5!"
      aria-pressed={pressed}
      aria-label={`Sessions with this agent, ${count}`}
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
      <span className="hidden lg:inline">
        {count > MAX_SHOWN_COUNT ? `${MAX_SHOWN_COUNT}+` : count}
      </span>
    </Button>
  );
}

export function AgentSessionsPanel({
  scope,
  agentId,
  agentSessionId,
  isNewSession,
  turnInFlight,
  openSessionIsDelegated = false,
  onClose,
}: {
  scope: Scope & { workspaceId: string };
  agentId: string;
  agentSessionId: string;
  isNewSession: boolean;
  turnInFlight: boolean;
  openSessionIsDelegated?: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const backendUrl = useBackendUrl();
  const { user, ownsWorkspace } = useAuth();
  const { mutate: mutateCache } = useSWRConfig();
  const canDelete = canChangeAgentSession(ownsWorkspace);
  const routes = workspaceRoutes(scope.orgId, scope.workspaceId);
  const [chosenTab, setChosenTab] = useState<TrayTab | null>(null);

  const { data: running } = useRunningSessions(agentId, scope);
  const sessionsPaging = useAgentSessionPages({
    scope,
    params: { agentId },
    pageSize: PAGE_SIZE,
  });

  const activeTabRef = useRef<TrayTab>("sessions");
  const delegatedPaging = useAgentSessionPages({
    scope,
    params: { agentId, kind: "delegated" },
    pageSize: PAGE_SIZE,
    refreshInterval: (latest) =>
      activeTabRef.current === "delegated" &&
      latest?.some((page) =>
        page.results.some((session) => session.status === "running"),
      )
        ? AGENT_SESSION_LIST_POLL_INTERVAL_MS
        : 0,
  });

  const openIsDelegated =
    openSessionIsDelegated ||
    delegatedPaging.results.some(
      (session) =>
        session.id === agentSessionId && session.delegatedBy !== undefined,
    );
  const activeTab: TrayTab =
    chosenTab ?? (openIsDelegated ? "delegated" : "sessions");
  activeTabRef.current = activeTab;
  const hasDelegated = delegatedPaging.results.length > 0;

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
    if (tab === "delegated") void delegatedPaging.mutate();
  };

  const deleteFlow = useDeleteFlow<SessionListRow>({
    delete: (session, url) => deleteAgentSession(url, scope, session.id),
    mutate: () => {
      if (!backendUrl) return;
      return Promise.all([
        sessionsPaging.mutate(),
        delegatedPaging.mutate(),
        mutateCache(agentListsAndSessionListsMatcher(backendUrl, scope)),
      ]);
    },
    onSuccess: (session) => {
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

  const listRef = useRef<HTMLDivElement>(null);
  const loaded = sessionsPaging.loaded;
  useLayoutEffect(() => {
    if (loaded && listRef.current)
      listRef.current.scrollTop = scrollTopByAgent.get(agentId) ?? 0;
  }, [loaded, agentId]);

  const activePaging =
    activeTab === "delegated" ? delegatedPaging : sessionsPaging;
  const loadMoreRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = loadMoreRef.current;
    if (!button || activePaging.isLoadingMore) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting)
          void activePaging.setSize((current) => current + 1);
      },
      { root: listRef.current, rootMargin: "200px" },
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, [
    activeTab,
    activePaging.hasMore,
    activePaging.isLoadingMore,
    activePaging.size,
    activePaging.setSize,
  ]);

  const list = (label: string, sessions: SessionListRow[]) => (
    <div>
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
            canDelete={canDelete}
            onDelete={deleteFlow.request}
          />
        ))}
      </ul>
    </div>
  );

  const loadMoreButton = (paging: typeof sessionsPaging) =>
    paging.hasMore ? (
      <Button
        ref={loadMoreRef}
        variant="ghost"
        size="sm"
        className="self-center"
        disabled={paging.isLoadingMore}
        onClick={() => void paging.setSize((current) => current + 1)}
      >
        Load more
      </Button>
    ) : null;

  const sessionsContent =
    !sessionsPaging.loaded && sessionsPaging.error ? (
      <ListError
        error={sessionsPaging.error}
        subject="sessions"
        onRetry={() => void sessionsPaging.mutate()}
      />
    ) : !sessionsPaging.loaded ? (
      <LoadingRegion
        label="Loading sessions"
        className="flex flex-col gap-5 px-2"
      >
        {Array.from({ length: 6 }, (_, index) => (
          <SkeletonLine key={index} />
        ))}
      </LoadingRegion>
    ) : (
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
        {recent.length > 0 && list("Recent", recent)}
        {!isNewSession && !replying.length && !recent.length && (
          <ListState variant="empty">No sessions yet.</ListState>
        )}
        {loadMoreButton(sessionsPaging)}
      </div>
    );

  const delegatedContent =
    !delegatedPaging.loaded && delegatedPaging.error ? (
      <ListError
        error={delegatedPaging.error}
        subject="delegated tasks"
        onRetry={() => void delegatedPaging.mutate()}
      />
    ) : !delegatedPaging.loaded ? (
      <LoadingRegion
        label="Loading delegated tasks"
        className="flex flex-col gap-5 px-2"
      >
        {Array.from({ length: 6 }, (_, index) => (
          <SkeletonLine key={index} />
        ))}
      </LoadingRegion>
    ) : (
      <div className="flex flex-col gap-6">
        <ul aria-label="Delegated tasks" className="flex flex-col gap-0.5">
          {delegatedPaging.results.map((session) => (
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
              canDelete={canDelete}
              onDelete={deleteFlow.request}
            />
          ))}
        </ul>
        {loadMoreButton(delegatedPaging)}
      </div>
    );

  const header = (tabs?: ReactNode) => (
    <div className="flex flex-col gap-3 border-b px-4 py-3">
      <div className="flex items-center justify-between">
        <h2 className="font-medium text-sm">Sessions with this agent</h2>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Close sessions panel"
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </div>
      {tabs}
    </div>
  );

  const body = (content: ReactNode) => (
    <div
      ref={listRef}
      className="flex-1 overflow-y-auto p-2 pt-4"
      onScroll={(event) =>
        scrollTopByAgent.set(agentId, event.currentTarget.scrollTop)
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
      {hasDelegated ? (
        <Tabs
          value={activeTab}
          onValueChange={(value) => selectTab(value as TrayTab)}
          className="flex min-h-0 flex-1 flex-col"
        >
          {header(
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="sessions">Sessions</TabsTrigger>
              <TabsTrigger value="delegated">Delegated tasks</TabsTrigger>
            </TabsList>,
          )}
          {body(
            <>
              <TabsContent value="sessions" className="mt-0">
                {sessionsContent}
              </TabsContent>
              <TabsContent value="delegated" className="mt-0">
                {delegatedContent}
              </TabsContent>
            </>,
          )}
        </Tabs>
      ) : (
        <>
          {header()}
          {body(sessionsContent)}
        </>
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
