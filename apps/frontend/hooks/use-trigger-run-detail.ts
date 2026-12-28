"use client";

import { useCallback, useEffect, useRef } from "react";
import type { RunEvent, TriggerRunDetailResponse } from "@platypus/schemas";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { useRevalidateOnRestore } from "@/hooks/use-revalidate-on-restore";
import { mergeRunEvents, nextSinceSeq } from "@/lib/run-timeline";
import { fetcher } from "@/lib/utils";
import type { Scope, Serialized } from "@/lib/api-write";

export const RUN_DETAIL_POLL_MS = 5_000;

export function triggerRunIsLive(
  status: TriggerRunDetailResponse["run"]["status"] | undefined,
): boolean {
  return status === "running" || status === "pending";
}

export function useRefreshOnEnd(live: boolean, refresh: () => unknown) {
  const wasLive = useRef(live);
  useEffect(() => {
    const ended = wasLive.current && !live;
    wasLive.current = live;
    if (ended) void refresh();
  }, [live, refresh]);
}

export function useTriggerRunDetail(scope: Scope, runId: string | null) {
  const held = useRef<{ runId: string | null; events: RunEvent[] }>({
    runId,
    events: [],
  });
  const fetchIncrementally = useCallback(
    async (url: string): Promise<Serialized<TriggerRunDetailResponse>> => {
      const previous = held.current.runId === runId ? held.current.events : [];
      const sinceSeq = nextSinceSeq(previous);
      const page = await fetcher<Serialized<TriggerRunDetailResponse>>(
        sinceSeq === undefined ? url : `${url}?sinceSeq=${sinceSeq}`,
      );
      const events = mergeRunEvents(previous, page.events);
      held.current = { runId, events };
      return { run: page.run, events };
    },
    [runId],
  );

  const result = useScopedSWR<TriggerRunDetailResponse>(
    runId ? `trigger-runs/${runId}` : "",
    runId ? scope : null,
    {
      fetcher: fetchIncrementally,
      refreshInterval: (latest) =>
        triggerRunIsLive(latest?.run.status) ? RUN_DETAIL_POLL_MS : 0,
      refreshWhenHidden: false,
      revalidateOnFocus: false,
    },
  );
  useRefreshOnEnd(triggerRunIsLive(result.data?.run.status), result.mutate);
  useRevalidateOnRestore(() => {
    if (runId) void result.mutate();
  });
  return result;
}
