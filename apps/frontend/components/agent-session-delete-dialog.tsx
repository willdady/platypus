"use client";

import { useEffect, useState } from "react";
import { useBackendUrl } from "@/components/auth-provider";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import {
  AGENT_SESSION_DELETE_CONSEQUENCE,
  AGENT_SESSION_DELETE_COUNT_FAILED_CONSEQUENCE,
  agentSessionDeleteConsequence,
} from "@/lib/agent-session-delete";
import {
  agentSessionListEntity,
  scopedUrl,
  type WorkspaceScope,
} from "@/lib/api-write";
import { fetcher } from "@/lib/utils";

type DelegatedCount =
  | {
      readonly agentSessionId: string;
      readonly status: "ready";
      readonly count: number;
    }
  | { readonly agentSessionId: string; readonly status: "failed" };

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
  const { orgId, workspaceId } = scope;
  const [delegated, setDelegated] = useState<DelegatedCount | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!open || !agentSessionId) {
      void Promise.resolve().then(() => {
        if (!cancelled) setDelegated(null);
      });
      return () => {
        cancelled = true;
      };
    }

    const load = async () => {
      try {
        if (!backendUrl) throw new Error("No backend URL");
        const data = await fetcher<{ totalCount: number }>(
          scopedUrl(
            backendUrl,
            agentSessionListEntity({
              parentAgentSessionId: agentSessionId,
              limit: 1,
            }),
            { orgId, workspaceId },
          ),
        );
        if (!cancelled) {
          setDelegated({
            agentSessionId,
            status: "ready",
            count: data.totalCount,
          });
        }
      } catch {
        if (!cancelled) {
          setDelegated({ agentSessionId, status: "failed" });
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [open, agentSessionId, backendUrl, orgId, workspaceId]);

  const current =
    open && agentSessionId && delegated?.agentSessionId === agentSessionId
      ? delegated
      : null;
  const loadingCount = open && Boolean(agentSessionId) && current === null;
  const consequence =
    current?.status === "failed"
      ? AGENT_SESSION_DELETE_COUNT_FAILED_CONSEQUENCE
      : current?.status === "ready"
        ? agentSessionDeleteConsequence(current.count)
        : AGENT_SESSION_DELETE_CONSEQUENCE;

  return (
    <DeleteConfirmDialog
      noun="session"
      name={name}
      consequence={consequence}
      confirmDisabled={loadingCount}
      open={open}
      onOpenChange={onOpenChange}
      onConfirm={onConfirm}
      loading={loading}
      error={error}
    />
  );
}
