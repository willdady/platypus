import {
  matchesCollectionList,
  matchesUrlKey,
  scopedUrl,
  type Scope,
} from "./api-write";

// why: a Session's read-only state and the Workspace's Agent lists all depend on the attachment
export function agentScopeMatcher(
  backendUrl: string,
  scope: Scope,
): (key: unknown) => boolean {
  const agentsUrl = scopedUrl(backendUrl, "agents", scope);
  const sessionsUrl = scopedUrl(backendUrl, "sessions", scope);
  return (key) =>
    matchesUrlKey(key, agentsUrl) || matchesUrlKey(key, sessionsUrl);
}

// why: deleting a Session can remove the last one that keeps a detached Agent in the Archived list
export function agentListsAndSessionListsMatcher(
  backendUrl: string,
  scope: Scope,
): (key: unknown) => boolean {
  const agentsUrl = scopedUrl(backendUrl, "agents", scope);
  return (key) =>
    matchesCollectionList(key, backendUrl, "sessions", scope) ||
    matchesUrlKey(key, agentsUrl);
}

export async function refreshAgentScope(
  backendUrl: string,
  scope: Scope,
  mutateCache: (matcher: (key: unknown) => boolean) => Promise<unknown>,
): Promise<void> {
  try {
    await mutateCache(agentScopeMatcher(backendUrl, scope));
  } catch {
    // why: revalidation is best-effort; the write already succeeded
  }
}
