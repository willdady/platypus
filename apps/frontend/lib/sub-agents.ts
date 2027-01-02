export function resolveSubAgents<T extends { id: string }>(
  agent: { subAgentIds: readonly string[] },
  agents: readonly T[],
): T[] {
  const byId = new Map(agents.map((candidate) => [candidate.id, candidate]));
  return agent.subAgentIds.flatMap((id) => {
    const subAgent = byId.get(id);
    return subAgent ? [subAgent] : [];
  });
}
