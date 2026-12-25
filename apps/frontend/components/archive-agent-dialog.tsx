"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import type { A2aEndpointListItem } from "@platypus/schemas";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useBackendUrl } from "@/components/auth-provider";
import { useMutation } from "@/hooks/use-mutation";
import { useResetOnChange } from "@/hooks/use-reset-on-change";
import { useScopedList } from "@/hooks/use-scoped-list";
import { archiveAgent } from "@/lib/agent-archive";
import { matchesUrlKey, scopedUrl, type Scope } from "@/lib/api-write";

export type ArchiveAgentTarget = {
  readonly id: string;
  readonly name: string;
};

export function ArchiveAgentDialog({
  agent,
  orgId,
  workspaceId,
  onClose,
  onArchived,
}: {
  agent: ArchiveAgentTarget | null;
  orgId: string;
  workspaceId?: string;
  onClose: () => void;
  onArchived?: () => void | Promise<void>;
}) {
  const backendUrl = useBackendUrl();
  const { mutate: mutateCache } = useSWRConfig();
  const scope: Scope = workspaceId ? { orgId, workspaceId } : { orgId };
  const { results: endpoints } = useScopedList<A2aEndpointListItem>(
    "a2a-endpoints",
    agent && workspaceId ? scope : null,
  );
  const [error, setError] = useState<string | null>(null);
  const endpointNames =
    agent && workspaceId
      ? endpoints
          .filter((endpoint) => endpoint.agentId === agent.id)
          .map((endpoint) => endpoint.name)
      : [];

  const { run: archive, pending } = useMutation(async () => {
    if (!agent || !backendUrl) return;
    setError(null);
    const outcome = await archiveAgent(backendUrl, scope, agent.id);
    if (outcome.outcome !== "success") {
      setError(outcome.message);
      return;
    }
    const agentsUrl = scopedUrl(backendUrl, "agents", scope);
    const sessionsUrl = scopedUrl(backendUrl, "sessions", scope);
    try {
      await mutateCache(
        (key) =>
          matchesUrlKey(key, agentsUrl) || matchesUrlKey(key, sessionsUrl),
      );
    } catch {
      // why: revalidation is best-effort; the dialog still closes on success
    }
    await onArchived?.();
    onClose();
  });

  useResetOnChange(agent?.id ?? null, () => setError(null));

  return (
    <ConfirmDialog
      open={agent !== null}
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      title={agent ? `Archive ${agent.name}?` : "Archive agent"}
      description={
        <>
          It leaves the sidebar and can&apos;t be used until you restore it. Its
          sessions are kept.
          {endpointNames.length > 0 ? (
            <>
              {" "}
              These A2A endpoints stop answering until then:{" "}
              {endpointNames.join(", ")}.
            </>
          ) : null}
        </>
      }
      confirmLabel="Archive"
      loadingLabel="Archiving..."
      loading={pending}
      error={error}
      onConfirm={() => void archive()}
    />
  );
}
