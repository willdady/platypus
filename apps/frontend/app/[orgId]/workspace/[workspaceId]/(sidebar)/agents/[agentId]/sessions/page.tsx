import type { Metadata } from "next";
import { AgentSessionsEntry } from "@/components/agent-sessions-entry";

export const metadata: Metadata = { title: "Sessions" };

async function AgentSessionsPage({
  params,
}: {
  params: Promise<{ orgId: string; workspaceId: string; agentId: string }>;
}) {
  const { orgId, workspaceId, agentId } = await params;

  return (
    <AgentSessionsEntry
      orgId={orgId}
      workspaceId={workspaceId}
      agentId={agentId}
    />
  );
}

export default AgentSessionsPage;
