"use client";

import { useSWRConfig } from "swr";
import { useBackendUrl } from "@/components/auth-provider";
import type { SessionListRow } from "@/components/agent-session-row";
import { useDeleteFlow } from "@/hooks/use-delete-flow";
import { agentListsAndSessionListsMatcher } from "@/lib/agent-scope-refresh";
import { deleteAgentSession } from "@/lib/agent-session-delete";
import type { WorkspaceScope } from "@/lib/api-write";

export function useAgentSessionDeleteFlow({
  scope,
  refreshLists,
  onDeleted,
}: {
  scope: WorkspaceScope;
  refreshLists: () => Promise<unknown>[];
  onDeleted?: (session: SessionListRow) => void | Promise<void>;
}) {
  const backendUrl = useBackendUrl();
  const { mutate: mutateCache } = useSWRConfig();
  return useDeleteFlow<SessionListRow>({
    delete: (session, url) => deleteAgentSession(url, scope, session.id),
    mutate: () => {
      if (!backendUrl) return;
      return Promise.all([
        ...refreshLists(),
        mutateCache(agentListsAndSessionListsMatcher(backendUrl, scope)),
      ]);
    },
    onSuccess: onDeleted,
  });
}
