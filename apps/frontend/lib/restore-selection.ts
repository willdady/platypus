import type { Agent, AgentSession } from "@platypus/schemas";
import type { Serialized } from "./api-write";

export type StoredSelection =
  | { type: "agent"; id: string }
  | { type: "provider"; providerId: string; modelId: string };

export type RestoreLadderInput = {
  agentSessionData: Pick<AgentSession, "agentId"> | undefined;
  storedSelection: StoredSelection | null;
  agents: Serialized<Agent>[];
};

export type RestoredSelection = {
  agentId: string;
};

export function resolveRestoredSelection({
  agentSessionData,
  storedSelection,
  agents,
}: RestoreLadderInput): RestoredSelection {
  if (agentSessionData) return { agentId: agentSessionData.agentId ?? "" };

  if (
    storedSelection?.type === "agent" &&
    agents.some((agent) => agent.id === storedSelection.id)
  ) {
    return { agentId: storedSelection.id };
  }

  return { agentId: agents[0]?.id ?? "" };
}
