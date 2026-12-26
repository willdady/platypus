"use client";

import { useEffect, useLayoutEffect, useRef, type ComponentProps } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSWRConfig } from "swr";
import useSWRInfinite from "swr/infinite";
import { Loader2, MessageSquare, XIcon } from "lucide-react";
import type { AgentSessionListItem } from "@platypus/schemas";
import { A2aClientIcon } from "@/components/a2a-client-icon";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { AgentSessionDeleteDialog } from "@/components/agent-session-delete-dialog";
import { LoadingRegion, SkeletonLine } from "@/components/list-skeletons";
import { ListError, ListState } from "@/components/list-state";
import { RowActionsMenu } from "@/components/row-actions-menu";
import { Button } from "@/components/ui/button";
import { useDeleteFlow } from "@/hooks/use-delete-flow";
import { useSidePanelCoversSession } from "@/hooks/use-side-panel-covers-session";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { agentListsAndSessionListsMatcher } from "@/lib/agent-scope-refresh";
import { a2aClientOf } from "@/lib/agent-session-a2a";
import { deleteAgentSession } from "@/lib/agent-session-delete";
import { agentSessionLabel } from "@/lib/agent-session-label";
import { AGENT_SESSION_LIST_POLL_INTERVAL_MS } from "@/lib/agent-session-list-poll";
import {
  agentSessionListEntity,
  scopedUrl,
  type Scope,
  type Serialized,
} from "@/lib/api-write";
import { canChangeAgentSession } from "@/lib/authorization";
import { withSessionsTray, workspaceRoutes } from "@/lib/routes";
import { cn, fetcher } from "@/lib/utils";

const PAGE_SIZE = 30;
const MAX_SHOWN_COUNT = 99;

type SessionList = { results: AgentSessionListItem[]; totalCount: number };
type SessionRow = Serialized<AgentSessionListItem>;

// why: opening a Session remounts the view, so these outlive it to keep the button and the tray still
const lastCountByWorkspace = new Map<string, number>();
const scrollTopByAgent = new Map<string, number>();

function useRunningSessions(agentId: string | undefined, scope: Scope) {
  return useScopedSWR<SessionList>(
    agentSessionListEntity({ agentId, status: "running", limit: 100 }),
    agentId ? scope : null,
    {
      refreshInterval: (latest?: Serialized<SessionList>) =>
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

// why: a tray that covers the Session closes on a pick, or the pick would change nothing on screen
export function SessionsTrayLink({
  href,
  agentId,
  trayOpen,
  ...props
}: Omit<ComponentProps<typeof Link>, "href"> & {
  href: string;
  agentId: string;
  trayOpen: boolean;
}) {
  const covers = useSidePanelCoversSession();
  return (
    <Link
      href={trayOpen && !covers ? withSessionsTray(href, agentId) : href}
      {...props}
    />
  );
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
  onClose,
}: {
  scope: Scope & { workspaceId: string };
  agentId: string;
  agentSessionId: string;
  isNewSession: boolean;
  turnInFlight: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const backendUrl = useBackendUrl();
  const { user, ownsWorkspace } = useAuth();
  const { mutate: mutateCache } = useSWRConfig();
  const canDelete = canChangeAgentSession(ownsWorkspace);
  const routes = workspaceRoutes(scope.orgId, scope.workspaceId);

  const { data: running } = useRunningSessions(agentId, scope);
  const { data, error, size, setSize, mutate } = useSWRInfinite<
    Serialized<SessionList>,
    unknown
  >(
    (index: number, previous: Serialized<SessionList> | null) => {
      if (!backendUrl || !user) return null;
      if (previous && index * PAGE_SIZE >= previous.totalCount) return null;
      return scopedUrl(
        backendUrl,
        agentSessionListEntity({
          agentId,
          limit: PAGE_SIZE,
          offset: index * PAGE_SIZE,
        }),
        scope,
      );
    },
    fetcher,
    { revalidateAll: true },
  );
  // why: a global refresh skips infinite lists, so this one follows the turn and the running Sessions itself
  const runningIds = running?.results.map((session) => session.id).join();
  useRefreshOnChange(
    `${turnInFlight}|${runningIds ?? ""}`,
    () => void mutate(),
  );

  const deleteFlow = useDeleteFlow<SessionRow>({
    delete: (session, url) => deleteAgentSession(url, scope, session.id),
    mutate: () => {
      if (!backendUrl) return;
      return Promise.all([
        mutate(),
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
  const recent = (data?.flatMap((page) => page.results) ?? []).filter(
    ({ id }) => !seen.has(id) && Boolean(seen.add(id)),
  );
  const hasMore =
    data !== undefined &&
    data.length * PAGE_SIZE < (data.at(-1)?.totalCount ?? 0);
  const isLoadingMore = data !== undefined && data.length < size;

  const listRef = useRef<HTMLDivElement>(null);
  const loaded = data !== undefined;
  useLayoutEffect(() => {
    if (loaded && listRef.current)
      listRef.current.scrollTop = scrollTopByAgent.get(agentId) ?? 0;
  }, [loaded, agentId]);

  const loadMoreRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = loadMoreRef.current;
    if (!button || isLoadingMore) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void setSize((current) => current + 1);
      },
      { root: listRef.current, rootMargin: "200px" },
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, [hasMore, isLoadingMore, size, setSize]);

  const rowClass = (current: boolean) =>
    cn(
      "group/session flex items-center gap-1 rounded-md pr-1 hover:bg-accent focus-within:bg-accent",
      current && "bg-accent font-medium",
    );
  const list = (label: string, sessions: SessionRow[]) => (
    <div>
      <h3 className="mb-2 px-2 text-muted-foreground text-xs font-medium uppercase">
        {label}
      </h3>
      <ul aria-label={label} className="flex flex-col gap-0.5">
        {sessions.map((session) => {
          const current = session.id === agentSessionId;
          const name = agentSessionLabel(session);
          const client = a2aClientOf(session);
          return (
            <li key={session.id} className={rowClass(current)}>
              <SessionsTrayLink
                href={routes.sessions.detail(session.id)}
                agentId={agentId}
                trayOpen
                aria-current={current ? "page" : undefined}
                className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-sm"
              >
                {client && <A2aClientIcon client={client} />}
                <span className="min-w-0 flex-1 truncate">{name}</span>
                {client && (
                  <span className="max-w-24 shrink-0 truncate text-xs text-muted-foreground">
                    {client}
                  </span>
                )}
                {session.status === "running" && (
                  <Loader2
                    role="img"
                    aria-label="Replying"
                    className="size-3 shrink-0 animate-spin text-muted-foreground"
                  />
                )}
              </SessionsTrayLink>
              {canDelete && (
                <div
                  className={cn(
                    "group-hover/session:opacity-100 group-focus-within/session:opacity-100 has-data-[state=open]:opacity-100 pointer-coarse:opacity-100",
                    !current && "opacity-0",
                  )}
                >
                  <RowActionsMenu
                    name={name}
                    size="icon-xs"
                    remove={{ onSelect: () => deleteFlow.request(session) }}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );

  return (
    <section
      aria-label="Agent sessions"
      className="flex size-full flex-col overflow-hidden"
    >
      <div className="flex items-center justify-between border-b px-4 py-3">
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
      <div
        ref={listRef}
        className="flex-1 overflow-y-auto p-2 pt-4"
        onScroll={(event) =>
          scrollTopByAgent.set(agentId, event.currentTarget.scrollTop)
        }
      >
        {!data && error ? (
          <ListError
            error={error}
            subject="sessions"
            onRetry={() => void mutate()}
          />
        ) : !data ? (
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
            {hasMore && (
              <Button
                ref={loadMoreRef}
                variant="ghost"
                size="sm"
                className="self-center"
                disabled={isLoadingMore}
                onClick={() => void setSize((current) => current + 1)}
              >
                Load more
              </Button>
            )}
          </div>
        )}
      </div>
      <AgentSessionDeleteDialog
        key={deleteFlow.target?.id ?? "closed"}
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
