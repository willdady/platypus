"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useSWRConfig } from "swr";
import { History, Network } from "lucide-react";
import type { Agent, AgentSessionListItem } from "@platypus/schemas";
import { AgentAvatar } from "@/components/agent-avatar";
import { AgentNotFound } from "@/components/agent-not-found";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { EmptyCard } from "@/components/empty-card";
import { FetchErrorNotice } from "@/components/fetch-error-notice";
import { ListError } from "@/components/list-state";
import { LoadingRegion } from "@/components/list-skeletons";
import {
  ListFooter,
  ListPagination,
  pageBounds,
  serverPage,
} from "@/components/list-pagination";
import { PageHeader } from "@/components/page-header";
import { RowActionsMenu } from "@/components/row-actions-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import { useDeleteFlow } from "@/hooks/use-delete-flow";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { canChangeAgentSession } from "@/lib/authorization";
import { agentSessionLabel } from "@/lib/agent-session-label";
import {
  agentSessionListEntity,
  scopedUrl,
  writeEntity,
  type Scope,
  type Serialized,
} from "@/lib/api-write";
import { workspaceRoutes } from "@/lib/routes";
import { replaceSearchParam } from "@/lib/search-params";
import { optionalFetcher } from "@/lib/utils";

const PAGE_SIZE = 20;
const PAGE_PARAM = "page";

type SessionList = {
  results: AgentSessionListItem[];
  totalCount: number;
};

type SessionRow = Serialized<AgentSessionListItem>;

function HistorySkeleton() {
  return (
    <LoadingRegion
      label="Loading sessions"
      className="border rounded-lg divide-y"
    >
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-3 py-3">
          <Skeleton className="h-4 w-56 max-w-full" />
        </div>
      ))}
    </LoadingRegion>
  );
}

export function AgentSessionHistory({
  orgId,
  workspaceId,
  agentId,
}: {
  orgId: string;
  workspaceId: string;
  agentId: string;
}) {
  const searchParams = useSearchParams();
  const backendUrl = useBackendUrl();
  const { mutate: mutateCache } = useSWRConfig();
  const { ownsWorkspace } = useAuth();
  const canDelete = canChangeAgentSession(ownsWorkspace);
  const scope: Scope = { orgId, workspaceId };
  const routes = workspaceRoutes(orgId, workspaceId);

  const requestedPage = Math.max(
    Number.parseInt(searchParams.get(PAGE_PARAM) ?? "", 10) || 1,
    1,
  );
  const sessionsEntity = agentSessionListEntity({
    agentId,
    limit: PAGE_SIZE,
    offset: (requestedPage - 1) * PAGE_SIZE,
  });

  const {
    data: agent,
    error: agentError,
    isLoading: agentLoading,
  } = useScopedSWR<Agent | null>(`agents/${agentId}`, scope, {
    fetcher: optionalFetcher,
  });

  const { data, error, isLoading, mutate } = useScopedSWR<SessionList>(
    sessionsEntity,
    scope,
  );

  const rows = data?.results ?? [];
  const totalCount = data?.totalCount ?? 0;
  const { page: currentPage, pageCount } = pageBounds(
    requestedPage,
    totalCount,
    PAGE_SIZE,
  );
  const pageWindow = serverPage(rows, currentPage, pageCount, PAGE_SIZE);
  const isClamped = Boolean(data) && currentPage !== requestedPage;

  useEffect(() => {
    if (!data) return;
    const { page } = pageBounds(requestedPage, data.totalCount, PAGE_SIZE);
    if (page !== requestedPage) {
      replaceSearchParam(PAGE_PARAM, page > 1 ? String(page) : null);
    }
  }, [data, requestedPage]);

  const deleteFlow = useDeleteFlow<SessionRow>({
    delete: (session, url) =>
      writeEntity(url, "sessions", scope, { id: session.id }),
    mutate: () => {
      if (!backendUrl) return;
      const sessionsUrl = scopedUrl(backendUrl, "sessions", scope);
      return mutateCache(
        (key: unknown) =>
          typeof key === "string" &&
          (key === sessionsUrl || key.startsWith(`${sessionsUrl}?`)),
      );
    },
    onSuccess: () => {
      if (rows.length === 1 && currentPage > 1) {
        replaceSearchParam(
          PAGE_PARAM,
          currentPage - 1 > 1 ? String(currentPage - 1) : null,
        );
      }
    },
  });

  if (agent === null) {
    return <AgentNotFound />;
  }

  return (
    <div className="flex justify-center py-8">
      <div className="w-full px-4 md:px-8 xl:w-4/5 max-w-4xl">
        <PageHeader
          title="History"
          description={
            agent ? (
              <span className="inline-flex items-center gap-2">
                <AgentAvatar agent={agent} className="size-5" />
                <span>{agent.name}</span>
              </span>
            ) : undefined
          }
        />

        {agentError && !agent && !agentLoading ? (
          <FetchErrorNotice
            error={agentError}
            subject="history"
            backHref={routes.root}
            backLabel="Back to Workspace"
          />
        ) : isLoading || isClamped ? (
          <HistorySkeleton />
        ) : error && !data ? (
          <ListError
            error={error}
            subject="sessions"
            onRetry={() => void mutate()}
          />
        ) : rows.length === 0 ? (
          <EmptyCard
            icon={<History />}
            title="No sessions yet"
            description="Sessions with this agent will appear here."
          />
        ) : (
          <>
            <ul
              aria-label="Session history"
              className="border rounded-lg divide-y"
            >
              {rows.map((session) => {
                const label = agentSessionLabel(session);
                const isA2A = session.a2aClientName !== undefined;
                const client = session.a2aClientName ?? "A2A client";
                return (
                  <li
                    key={session.id}
                    className="flex items-center gap-2 px-3 py-2"
                  >
                    <Link
                      href={routes.sessions.detail(session.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 py-1"
                    >
                      {isA2A && (
                        <Network
                          className="size-3 shrink-0 text-muted-foreground"
                          role="img"
                          aria-label={`Over A2A from ${client}`}
                        >
                          <title>{`Over A2A from ${client}`}</title>
                        </Network>
                      )}
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      {isA2A && (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {client}
                        </span>
                      )}
                    </Link>
                    {canDelete && (
                      <RowActionsMenu
                        name={label}
                        remove={{
                          onSelect: () => deleteFlow.request(session),
                        }}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
            <ListFooter
              className="mt-4"
              pagination={
                <ListPagination
                  page={pageWindow}
                  param={PAGE_PARAM}
                  aria-label="History pages"
                />
              }
            />
          </>
        )}
      </div>

      <DeleteConfirmDialog
        noun="session"
        name={
          deleteFlow.target ? agentSessionLabel(deleteFlow.target) : undefined
        }
        consequence="Its files are deleted too. Artifacts it created are kept."
        {...deleteFlow.dialogProps}
      />
    </div>
  );
}
