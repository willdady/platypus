"use client";

import { useRouter } from "next/navigation";
import { useSWRConfig } from "swr";
import { useBackendUrl } from "@/components/auth-provider";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { RowActionsMenu } from "@/components/row-actions-menu";
import { useDeleteFlow } from "@/hooks/use-delete-flow";
import {
  AGENT_SESSION_DELETE_CONSEQUENCE,
  deleteAgentSession,
} from "@/lib/agent-session-delete";
import { matchesCollectionList } from "@/lib/api-write";
import { workspaceRoutes } from "@/lib/routes";

type SessionTarget = {
  id: string;
  label: string;
  agentId?: string;
};

export function AgentSessionDeleteMenu({
  orgId,
  workspaceId,
  agentSessionId,
  label,
  agentId,
}: {
  orgId: string;
  workspaceId: string;
  agentSessionId: string;
  label: string;
  agentId?: string;
}) {
  const backendUrl = useBackendUrl();
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const scope = { orgId, workspaceId };
  const routes = workspaceRoutes(orgId, workspaceId);

  const deleteFlow = useDeleteFlow<SessionTarget>({
    delete: (target, url) => deleteAgentSession(url, scope, target.id),
    mutate: () => {
      if (!backendUrl) return;
      return mutate((key) =>
        matchesCollectionList(key, backendUrl, "sessions", scope),
      );
    },
    onSuccess: (target) => {
      router.push(
        target.agentId
          ? routes.sessions.forAgent(target.agentId)
          : routes.sessions.root,
      );
    },
  });

  return (
    <>
      <RowActionsMenu
        name={label}
        size="icon-sm"
        remove={{
          onSelect: () =>
            deleteFlow.request({
              id: agentSessionId,
              label,
              agentId,
            }),
        }}
      />
      <DeleteConfirmDialog
        noun="session"
        name={deleteFlow.target?.label}
        consequence={AGENT_SESSION_DELETE_CONSEQUENCE}
        {...deleteFlow.dialogProps}
      />
    </>
  );
}
