export const AGENT_LIST_POLL_INTERVAL_MS = 3_000;
export const AGENT_LIST_IDLE_POLL_INTERVAL_MS = 30_000;

type SidebarAgent = {
  name: string;
  isPinned?: boolean;
  lastActiveAt?: string | Date | null;
  isRunning?: boolean;
};

function timeOf(value: string | Date): number {
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

function byName(a: { name: string }, b: { name: string }): number {
  return a.name.localeCompare(b.name);
}

export function sortAgentsForSidebar<T extends SidebarAgent>(
  agents: readonly T[],
): T[] {
  const pinned = agents.filter((agent) => agent.isPinned).sort(byName);
  const active = agents
    .filter((agent) => !agent.isPinned && agent.lastActiveAt)
    .sort(
      (a, b) =>
        timeOf(b.lastActiveAt!) - timeOf(a.lastActiveAt!) || byName(a, b),
    );
  const rest = agents
    .filter((agent) => !agent.isPinned && !agent.lastActiveAt)
    .sort(byName);
  return [...pinned, ...active, ...rest];
}

export function filterAgentsByName<T extends { name: string }>(
  agents: readonly T[],
  query: string,
): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...agents];
  return agents.filter((agent) => agent.name.toLowerCase().includes(needle));
}

export function agentListPollIntervalMs(
  agents: readonly Pick<SidebarAgent, "isRunning">[],
): number {
  return agents.some((agent) => agent.isRunning)
    ? AGENT_LIST_POLL_INTERVAL_MS
    : AGENT_LIST_IDLE_POLL_INTERVAL_MS;
}
