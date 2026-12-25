import { workspaceRouteRest } from "./active-agent";

export const AGENT_SESSION_LIST_POLL_INTERVAL_MS = 3_000;

export function activeAgentSessionIdFromPathname(
  pathname: string,
  orgId: string | undefined,
  workspaceId: string | undefined,
): string | null {
  const rest = workspaceRouteRest(pathname, orgId, workspaceId);
  if (rest === null) return null;
  return /^\/sessions\/([^/]+)/.exec(rest)?.[1] ?? null;
}
