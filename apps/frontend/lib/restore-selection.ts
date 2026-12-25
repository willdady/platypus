import type { Agent, AgentSession } from "@platypus/schemas";
import type { Serialized } from "./api-write";

export type RestoreLadderInput = {
  agentSessionData: Pick<AgentSession, "agentId"> | undefined;
  agents: Serialized<Agent>[];
  initialAgentId?: string;
};

export type RestoredSelection = {
  agentId: string;
};

export function resolveRestoredSelection({
  agentSessionData,
  agents,
  initialAgentId,
}: RestoreLadderInput): RestoredSelection {
  if (agentSessionData) return { agentId: agentSessionData.agentId ?? "" };

  if (initialAgentId && agents.some((agent) => agent.id === initialAgentId)) {
    return { agentId: initialAgentId };
  }

  return { agentId: agents[0]?.id ?? "" };
}
