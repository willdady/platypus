import { matchesUrlKey, scopedUrl, type Scope } from "./api-write";

// why: a Session's read-only state and the Workspace's Agent lists all depend on the attachment
export function agentScopeKeys(
  backendUrl: string,
  scope: Scope,
): (key: unknown) => boolean {
  const agentsUrl = scopedUrl(backendUrl, "agents", scope);
  const sessionsUrl = scopedUrl(backendUrl, "sessions", scope);
  return (key) =>
    matchesUrlKey(key, agentsUrl) || matchesUrlKey(key, sessionsUrl);
}
