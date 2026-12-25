import type { Agent, AgentSession } from "@platypus/schemas";
import type { Serialized } from "./api-write";

export type StoredSelection =
  | { type: "agent"; id: string }
  | { type: "provider"; providerId: string; modelId: string };

export function selectionStorageKey(workspaceId: string): string {
  return `platypus:workspace:${workspaceId}:lastSelection`;
}

export function readStoredSelection(
  workspaceId: string,
): StoredSelection | null {
  try {
    const item = localStorage.getItem(selectionStorageKey(workspaceId));
    if (!item) return null;
    const stored = JSON.parse(item) as { value?: StoredSelection } | null;
    return stored?.value ?? null;
  } catch {
    return null;
  }
}

export function writeStoredSelection(
  workspaceId: string,
  value: StoredSelection,
): void {
  try {
    localStorage.setItem(
      selectionStorageKey(workspaceId),
      JSON.stringify({ value }),
    );
  } catch {
    // why: nothing to recover and nothing the user could act on
  }
}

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
