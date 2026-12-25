import type { AgentSessionListItem } from "@platypus/schemas";
import type { Serialized } from "./api-write";

export const AGENT_SESSION_LIST_POLL_INTERVAL_MS = 3_000;

export const MISSING_AGENT_SESSION_WATCH_MS = 60_000;

export type ListedAgentSession = Pick<
  Serialized<AgentSessionListItem>,
  "id" | "status"
>;

export type WatchedAgentSession = {
  id: string;
  since: number;
};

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

function watchedAfterFetch({
  watched,
  listedIds,
  activeAgentSessionId,
  now,
}: {
  watched: WatchedAgentSession[];
  listedIds: Set<string>;
  activeAgentSessionId: string | null;
  now: number;
}): WatchedAgentSession[] {
  const next = watched.filter(
    (entry) =>
      !listedIds.has(entry.id) &&
      (entry.id === activeAgentSessionId ||
        now - entry.since <= MISSING_AGENT_SESSION_WATCH_MS),
  );
  if (
    activeAgentSessionId &&
    !listedIds.has(activeAgentSessionId) &&
    !next.some((entry) => entry.id === activeAgentSessionId)
  ) {
    next.push({ id: activeAgentSessionId, since: now });
  }
  return next;
}

export function agentSessionListPoll({
  watched,
  listed,
  activeAgentSessionId,
  now,
}: {
  watched: WatchedAgentSession[];
  listed: ListedAgentSession[] | undefined;
  activeAgentSessionId: string | null;
  now: number;
}): { watched: WatchedAgentSession[]; intervalMs: number } {
  const listedIds = new Set(
    (listed ?? []).map((agentSession) => agentSession.id),
  );
  const nextWatched = watchedAfterFetch({
    watched,
    listedIds,
    activeAgentSessionId,
    now,
  });

  if (!listed) return { watched: nextWatched, intervalMs: 0 };

  const pending =
    listed.some((agentSession) => agentSession.status === "running") ||
    nextWatched.some(
      (entry) =>
        !listedIds.has(entry.id) &&
        now - entry.since <= MISSING_AGENT_SESSION_WATCH_MS,
    );

  return {
    watched: nextWatched,
    intervalMs: pending ? AGENT_SESSION_LIST_POLL_INTERVAL_MS : 0,
  };
}
