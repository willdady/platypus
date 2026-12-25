export function activeAgentIdFromPath({
  pathname,
  orgId,
  workspaceId,
  searchAgentId,
  sessionAgentId,
}: {
  pathname: string;
  orgId: string | undefined;
  workspaceId: string | undefined;
  searchAgentId?: string | null;
  sessionAgentId?: string | null;
}): string | null {
  if (!orgId || !workspaceId) return null;
  const prefix = `/${orgId}/workspace/${workspaceId}`;
  if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return null;
  const rest = pathname.slice(prefix.length);

  const agentRoute = /^\/agents\/([^/]+)\/(?:history|sessions)\/?$/.exec(rest);
  if (agentRoute) return decodeURIComponent(agentRoute[1]);

  if (/^\/sessions\/[^/]+/.test(rest)) {
    return sessionAgentId ?? searchAgentId ?? null;
  }
  if (rest === "/sessions" || rest === "/sessions/") {
    return searchAgentId ?? null;
  }
  return null;
}
