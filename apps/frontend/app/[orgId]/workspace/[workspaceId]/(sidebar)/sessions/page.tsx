"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useSWRConfig } from "swr";
import { nanoid } from "nanoid";
import { AgentSessionView } from "@/components/agent-session-view";
import { useBackendUrl } from "@/components/auth-provider";
import { scopedUrl } from "@/lib/api-write";
import { workspaceRoutes } from "@/lib/routes";

function AgentSessionPage() {
  const router = useRouter();
  const { orgId, workspaceId } = useParams<{
    orgId: string;
    workspaceId: string;
  }>();
  const searchParams = useSearchParams();
  const backendUrl = useBackendUrl();
  const { mutate } = useSWRConfig();
  const routes = useMemo(
    () => workspaceRoutes(orgId, workspaceId),
    [orgId, workspaceId],
  );

  const requestedAgentId = searchParams.get("agentId") || undefined;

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

  useEffect(() => {
    if (!requestedAgentId) {
      router.replace(routes.root);
      return;
    }
    const params = new URLSearchParams(searchParams.toString());
    params.set("agentId", requestedAgentId);
    router.replace(
      `${routes.sessions.detail(agentSessionId)}?${params.toString()}`,
    );
  }, [
    orgId,
    workspaceId,
    router,
    searchParams,
    agentSessionId,
    requestedAgentId,
    routes,
  ]);

  if (!requestedAgentId) return null;

  return (
    <AgentSessionView
      orgId={orgId}
      workspaceId={workspaceId}
      agentSessionId={agentSessionId}
      initialAgentId={requestedAgentId}
      isNewSessionRoute
    />
  );
}

export default AgentSessionPage;
