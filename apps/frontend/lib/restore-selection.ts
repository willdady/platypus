import type { Agent, Chat } from "@platypus/schemas";
import type { Serialized } from "./api-write";

export type StoredSelection =
  | { type: "agent"; id: string }
  | { type: "provider"; providerId: string; modelId: string };

export type RestoreLadderInput = {
  chatData: Pick<Chat, "agentId"> | undefined;
  storedSelection: StoredSelection | null;
  agents: Serialized<Agent>[];
};

export type RestoredSelection = {
  agentId: string;
};

export function resolveRestoredSelection({
  chatData,
  storedSelection,
  agents,
}: RestoreLadderInput): RestoredSelection {
  if (chatData) return { agentId: chatData.agentId ?? "" };

  if (
    storedSelection?.type === "agent" &&
    agents.some((agent) => agent.id === storedSelection.id)
  ) {
    return { agentId: storedSelection.id };
  }

  return { agentId: agents[0]?.id ?? "" };
}
