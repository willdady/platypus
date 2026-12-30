import type { Metadata } from "next";
import { SeededReads } from "@/components/auth-provider";
import { AgentSessionView } from "@/components/agent-session-view";
import { backendPath, readSeeds } from "@/lib/server-read";
import { AgentSessionDocumentTitle } from "./agent-session-document-title";

export const metadata: Metadata = { title: "Session" };

async function AgentSessionWithIdPage({
  params,
  searchParams,
}: {
  params: Promise<{
    orgId: string;
    workspaceId: string;
    agentSessionId: string;
  }>;
  searchParams: Promise<{ agentId?: string | string[] }>;
}) {
  const { orgId, workspaceId, agentSessionId } = await params;
  const { agentId } = await searchParams;
  const seeds = await readSeeds([
    backendPath`/organizations/${orgId}/workspaces/${workspaceId}/sessions/${agentSessionId}`,
  ]);

  return (
    <SeededReads seeds={seeds}>
      <AgentSessionDocumentTitle
        orgId={orgId}
        workspaceId={workspaceId}
        agentSessionId={agentSessionId}
      />
      <AgentSessionView
        orgId={orgId}
        workspaceId={workspaceId}
        agentSessionId={agentSessionId}
        initialAgentId={
          typeof agentId === "string" && agentId ? agentId : undefined
        }
      />
    </SeededReads>
  );
}

export default AgentSessionWithIdPage;
