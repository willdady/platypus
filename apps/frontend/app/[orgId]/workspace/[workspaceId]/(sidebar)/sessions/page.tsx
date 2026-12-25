"use client";

import { useEffect, useState } from "react";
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
    if (!orgId || !workspaceId) return;

    const queryString = searchParams.toString();
    const agentSessionPath = workspaceRoutes(
      orgId,
      workspaceId,
    ).sessions.detail(agentSessionId);
    const redirectUrl = queryString
      ? `${agentSessionPath}?${queryString}`
      : agentSessionPath;
    router.replace(redirectUrl);
  }, [orgId, workspaceId, router, searchParams, agentSessionId]);

  return (
    <AgentSessionView
      orgId={orgId}
      workspaceId={workspaceId}
      agentSessionId={agentSessionId}
      initialAgentId={searchParams.get("agentId") || undefined}
    />
  );
}

export default AgentSessionPage;
