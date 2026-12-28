"use client";

import { useCallback, useRef } from "react";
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

export function useTriggerRunDetail(scope: Scope, runId: string) {
  const heldEvents = useRef<RunEvent[]>([]);
  const fetchIncrementally = useCallback(
    async (url: string): Promise<Serialized<TriggerRunDetailResponse>> => {
      const sinceSeq = nextSinceSeq(heldEvents.current);
      const page = await fetcher<Serialized<TriggerRunDetailResponse>>(
        sinceSeq === undefined ? url : `${url}?sinceSeq=${sinceSeq}`,
      );
      heldEvents.current = mergeRunEvents(heldEvents.current, page.events);
      return { run: page.run, events: heldEvents.current };
    },
    [],
  );

  const result = useScopedSWR<TriggerRunDetailResponse>(
    `trigger-runs/${runId}`,
    scope,
    {
      fetcher: fetchIncrementally,
      refreshInterval: (latest) =>
        triggerRunIsLive(latest?.run.status) ? RUN_DETAIL_POLL_MS : 0,
      refreshWhenHidden: false,
      revalidateOnFocus: false,
    },
  );
  useRevalidateOnRestore(() => void result.mutate());
  return result;
}
