import { useScopedSWR } from "@/hooks/use-scoped-swr";
import type { Scope } from "@/lib/api-write";

// why: a second read of the same key, so its timer comes from data already read; a function refreshInterval restarts its timer on every redraw
export function useRefreshEvery(
  entity: string,
  scope: Scope | null,
  intervalMs: number,
  fetcher?: (url: string) => Promise<unknown>,
) {
  useScopedSWR<unknown>(entity, scope, {
    ...(fetcher && { fetcher }),
    refreshInterval: intervalMs,
    revalidateOnMount: false,
    revalidateIfStale: false,
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
  });
}
