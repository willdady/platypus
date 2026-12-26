"use client";

import { useSWRConfig } from "swr";
import { useBackendUrl } from "@/components/auth-provider";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import {
  AGENT_SESSION_DELETE_CONSEQUENCE,
  agentSessionDeleteConsequence,
} from "@/lib/agent-session-delete";
import {
  agentSessionListEntity,
  scopedUrl,
  type WorkspaceScope,
} from "@/lib/api-write";
import { useScopedSWR } from "@/hooks/use-scoped-swr";

type AgentSessionDeleteDialogProps = {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly scope: WorkspaceScope;
  readonly agentSessionId?: string;
  readonly name?: string;
  readonly onConfirm: () => void;
  readonly loading?: boolean;
  readonly error?: string | null;
};

export function AgentSessionDeleteDialog({
  open,
  onOpenChange,
  scope,
  agentSessionId,
  name,
  onConfirm,
  loading,
  error,
}: AgentSessionDeleteDialogProps) {
  const backendUrl = useBackendUrl();
  const { cache } = useSWRConfig();
  const entity = agentSessionId
    ? agentSessionListEntity({ parentAgentSessionId: agentSessionId, limit: 1 })
    : "sessions";
  const countKey =
    open && agentSessionId && backendUrl
      ? scopedUrl(backendUrl, entity, scope)
      : null;
  const {
    data,
    error: countError,
    isValidating,
  } = useScopedSWR<{
    totalCount: number;
  }>(entity, open && agentSessionId ? scope : null, {
    dedupingInterval: 0,
    revalidateOnMount: true,
    shouldRetryOnError: false,
  });

  const hasFreshCount = !countError && !isValidating && data !== undefined;
  const loadingCount =
    open && Boolean(agentSessionId) && !hasFreshCount && !countError;
  const consequence = countError
    ? agentSessionDeleteConsequence(null)
    : data
      ? agentSessionDeleteConsequence(data.totalCount)
      : AGENT_SESSION_DELETE_CONSEQUENCE;

  const handleOpenChange = (next: boolean) => {
    if (!next && countKey) cache.delete(countKey);
    onOpenChange(next);
  };

  return (
    <DeleteConfirmDialog
      noun="session"
      name={name}
      consequence={consequence}
      confirmDisabled={loadingCount}
      open={open}
      onOpenChange={handleOpenChange}
      onConfirm={onConfirm}
      loading={loading}
      error={error}
    />
  );
}
