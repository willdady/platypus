"use client";

import { useMemo } from "react";
import type { AgentSession } from "@platypus/schemas";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { useWorkspace } from "@/hooks/use-workspace";
import { useDocumentTitle } from "@/hooks/use-document-title";
import { agentSessionLabel } from "@/lib/agent-session-label";
import { optionalFetcher } from "@/lib/utils";

// why: a server await would suspend every navigation into a Session, flashing a skeleton
export function AgentSessionDocumentTitle({
  orgId,
  workspaceId,
  agentSessionId,
}: {
  orgId: string;
  workspaceId: string;
  agentSessionId: string;
}) {
  const scope = useMemo(() => ({ orgId, workspaceId }), [orgId, workspaceId]);
  const { data: agentSession } = useScopedSWR<AgentSession | null>(
    `sessions/${agentSessionId}`,
    scope,
    {
      fetcher: optionalFetcher,
    },
  );
  const { data: workspace } = useWorkspace(orgId, workspaceId);
  useDocumentTitle(
    agentSession ? agentSessionLabel(agentSession) : undefined,
    workspace?.name,
  );
  return null;
}
