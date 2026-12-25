export const AGENT_SESSION_LIST_POLL_INTERVAL_MS = 3_000;

export function activeAgentSessionIdFromPathname(
  pathname: string,
  orgId: string | undefined,
  workspaceId: string | undefined,
): string | null {
  if (!orgId || !workspaceId) return null;
  const segments = pathname.split("/").filter(Boolean);
  const [
    routeOrgId,
    workspaceLiteral,
    routeWorkspaceId,
    sessionsLiteral,
    agentSessionId,
  ] = segments;
  if (routeOrgId !== orgId || workspaceLiteral !== "workspace") return null;
  if (routeWorkspaceId !== workspaceId || sessionsLiteral !== "sessions")
    return null;
  return agentSessionId ?? null;
}
