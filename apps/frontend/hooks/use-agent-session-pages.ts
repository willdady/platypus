"use client";

import { useCallback, useEffect } from "react";
import useSWRInfinite, { type SWRInfiniteConfiguration } from "swr/infinite";
import type { AgentSessionListItem } from "@platypus/schemas";
import { useAuth, useBackendUrl } from "@/components/auth-provider";
import {
  agentSessionListEntity,
  scopedUrl,
  type Scope,
  type Serialized,
} from "@/lib/api-write";
import { fetcher } from "@/lib/utils";

export type AgentSessionList = {
  results: AgentSessionListItem[];
  totalCount: number;
};
export type AgentSessionPage = Serialized<AgentSessionList>;
export type AgentSessionPageParams = {
  readonly agentId?: string;
  readonly kind?:
    "interactive" | "a2a" | "delegated" | "trigger_run" | "automated";
  readonly parentAgentSessionId?: string;
  readonly status?: "running";
};

export const AGENT_SESSION_PAGE_SIZE = 30;

export function useAgentSessionPages({
  scope,
  params,
  pageSize = AGENT_SESSION_PAGE_SIZE,
  fetchAll = false,
  refreshInterval,
  onSuccess,
}: {
  scope: Scope | null;
  params: AgentSessionPageParams;
  pageSize?: number;
  fetchAll?: boolean;
  refreshInterval?: SWRInfiniteConfiguration<
    AgentSessionPage,
    unknown
  >["refreshInterval"];
  onSuccess?: SWRInfiniteConfiguration<AgentSessionPage, unknown>["onSuccess"];
}) {
  const { user } = useAuth();
  const backendUrl = useBackendUrl();
  const { agentId, kind, parentAgentSessionId, status } = params;
  const getKey = useCallback(
    (index: number, previous: AgentSessionPage | null) => {
      if (!backendUrl || !user || !scope) return null;
      if (previous && index * pageSize >= previous.totalCount) return null;
      return scopedUrl(
        backendUrl,
        agentSessionListEntity({
          agentId,
          kind,
          parentAgentSessionId,
          status,
          limit: pageSize,
          offset: index * pageSize,
        }),
        scope,
      );
    },
    [
      backendUrl,
      user,
      scope,
      pageSize,
      agentId,
      kind,
      parentAgentSessionId,
      status,
    ],
  );
  const { data, error, size, setSize, mutate } = useSWRInfinite<
    AgentSessionPage,
    unknown
  >(getKey, fetcher, {
    revalidateAll: true,
    refreshWhenHidden: false,
    ...(refreshInterval === undefined ? {} : { refreshInterval }),
    ...(onSuccess === undefined ? {} : { onSuccess }),
  });

  const pages = data ?? [];
  const seen = new Set<string>();
  const results = pages
    .flatMap((page) => page.results ?? [])
    .filter(({ id }) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  const lastPage = pages.at(-1);
  const loaded = data !== undefined;
  const hasMore =
    loaded &&
    pages.length > 0 &&
    pages.length * pageSize < (lastPage?.totalCount ?? 0) &&
    (lastPage?.results.length ?? 0) > 0;
  const isLoadingMore = loaded && pages.length < size;

  useEffect(() => {
    if (!fetchAll || !loaded || !hasMore || isLoadingMore) return;
    void setSize((current) => current + 1);
  }, [fetchAll, loaded, hasMore, isLoadingMore, setSize]);

  return {
    results,
    totalCount: lastPage?.totalCount,
    error,
    setSize,
    mutate,
    loaded,
    hasMore,
    isLoadingMore,
  };
}
