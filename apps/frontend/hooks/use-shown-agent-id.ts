import { usePathname, useSearchParams } from "next/navigation";
import type { AgentSession } from "@platypus/schemas";
import { useIsHydrating } from "@/hooks/use-is-hydrating";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { activeAgentIdFromPath } from "@/lib/active-agent";
import { activeAgentSessionIdFromPathname } from "@/lib/agent-session-list-poll";
import { optionalFetcher } from "@/lib/utils";

export function useShownAgentId(scope: { orgId: string; workspaceId: string }) {
  const { orgId, workspaceId } = scope;
  const pathname = usePathname();
  const searchAgentId = useSearchParams().get("agentId");
  const sessionId = activeAgentSessionIdFromPathname(
    pathname,
    orgId,
    workspaceId,
  );
  // why: shares the Session screen's SWR key, so the Agent is still known once ?agentId is stripped
  const { data: session } = useScopedSWR<AgentSession | null>(
    sessionId ? `sessions/${sessionId}` : "",
    sessionId ? scope : null,
    { fetcher: optionalFetcher },
  );
  // why: the server draws the sidebar before it knows the Session, so its HTML names no Agent
  const isHydrating = useIsHydrating();
  return activeAgentIdFromPath({
    pathname,
    orgId,
    workspaceId,
    searchAgentId,
    sessionAgentId: isHydrating ? undefined : session?.agentId,
  });
}
