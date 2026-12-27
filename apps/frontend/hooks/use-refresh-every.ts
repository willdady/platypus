import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { optionalFetcher } from "@/lib/utils";
import type { Scope } from "@/lib/api-write";

// why: a second read of the same key, so its timer comes from data already read; a function refreshInterval restarts its timer on every redraw
export function useRefreshEvery(
  entity: string,
  scope: Scope,
  intervalMs: number,
) {
  useScopedSWR<unknown>(entity, scope, {
    fetcher: optionalFetcher,
    refreshInterval: intervalMs,
    revalidateOnMount: false,
    revalidateIfStale: false,
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
  });
}
