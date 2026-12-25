"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useSWRConfig } from "swr";
import { useBackendUrl } from "@/components/auth-provider";
import { restoreAgent } from "@/lib/agent-archive";
import { matchesUrlKey, scopedUrl, type Scope } from "@/lib/api-write";

export function useRestoreArchivedAgent(scope: Scope) {
  const backendUrl = useBackendUrl();
  const { mutate: mutateCache } = useSWRConfig();
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const restore = async (
    agent: { readonly id: string },
    onRestored?: () => void | Promise<void>,
  ) => {
    if (!backendUrl) return;
    setRestoringId(agent.id);
    const outcome = await restoreAgent(backendUrl, scope, agent.id);
    if (outcome.outcome === "success") {
      try {
        const agentsUrl = scopedUrl(backendUrl, "agents", scope);
        const sessionsUrl = scopedUrl(backendUrl, "sessions", scope);
        await mutateCache(
          (key) =>
            matchesUrlKey(key, agentsUrl) || matchesUrlKey(key, sessionsUrl),
        );
      } catch {
        // why: the list mutations below are the source of truth on success
      }
      await onRestored?.();
    } else {
      toast.error(outcome.message);
    }
    setRestoringId(null);
  };

  return { restoringId, restore };
}
