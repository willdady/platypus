"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useSWRConfig } from "swr";
import { nanoid } from "nanoid";
import type { Agent } from "@platypus/schemas";
import { AgentSessionView } from "@/components/agent-session-view";
import { useBackendUrl } from "@/components/auth-provider";
import { useScopedList } from "@/hooks/use-scoped-list";
import { scopedUrl } from "@/lib/api-write";
import { workspaceRoutes } from "@/lib/routes";
import {
  readStoredSelection,
  resolveRestoredSelection,
} from "@/lib/restore-selection";

function AgentSessionPage() {
  const router = useRouter();
  const { orgId, workspaceId } = useParams<{
    orgId: string;
    workspaceId: string;
  }>();
  const searchParams = useSearchParams();
  const backendUrl = useBackendUrl();
  const { mutate } = useSWRConfig();
  const scope = useMemo(() => ({ orgId, workspaceId }), [orgId, workspaceId]);
  const { data: agentsData, results: agents } = useScopedList<Agent>(
    "agents",
    scope,
  );

  const [agentSessionId] = useState(() => {
    const id = nanoid();
    if (backendUrl) {
      void mutate(
        scopedUrl(backendUrl, `sessions/${id}`, { orgId, workspaceId }),
        null,
        { revalidate: false },
      );
    }
    return id;
  });

  const requestedAgentId = searchParams.get("agentId") || undefined;
  const initialAgentId = useMemo(() => {
    if (requestedAgentId) return requestedAgentId;
    if (agentsData === undefined) return undefined;
    const { agentId } = resolveRestoredSelection({
      agentSessionData: undefined,
      storedSelection: readStoredSelection(workspaceId),
      agents,
    });
    return agentId || undefined;
  }, [requestedAgentId, agentsData, agents, workspaceId]);

  useEffect(() => {
    if (!orgId || !workspaceId) return;
    if (!initialAgentId) return;

    const params = new URLSearchParams(searchParams.toString());
    if (!requestedAgentId) params.set("agentId", initialAgentId);
    const queryString = params.toString();
    const agentSessionPath = workspaceRoutes(
      orgId,
      workspaceId,
    ).sessions.detail(agentSessionId);
    const redirectUrl = queryString
      ? `${agentSessionPath}?${queryString}`
      : agentSessionPath;
    router.replace(redirectUrl);
  }, [
    orgId,
    workspaceId,
    router,
    searchParams,
    agentSessionId,
    initialAgentId,
    requestedAgentId,
  ]);

  return (
    <AgentSessionView
      orgId={orgId}
      workspaceId={workspaceId}
      agentSessionId={agentSessionId}
      initialAgentId={initialAgentId}
      isNewSessionRoute
    />
  );
}

export default AgentSessionPage;
