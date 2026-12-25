import type { Metadata } from "next";
import { AgentSessionHistory } from "@/components/agent-session-history";

export const metadata: Metadata = { title: "History" };

async function AgentHistoryPage({
  params,
}: {
  params: Promise<{ orgId: string; workspaceId: string; agentId: string }>;
}) {
  const { orgId, workspaceId, agentId } = await params;

  return (
    <AgentSessionHistory
      orgId={orgId}
      workspaceId={workspaceId}
      agentId={agentId}
    />
  );
}

export default AgentHistoryPage;
