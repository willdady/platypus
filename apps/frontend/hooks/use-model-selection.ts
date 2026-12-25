import { useMemo } from "react";
import type { Agent, AgentSession } from "@platypus/schemas";
import {
  resolveRestoredSelection,
  type RestoredSelection,
} from "@/lib/restore-selection";
import type { Serialized } from "@/lib/api-write";

export type ModelSelection = {
  agentId: string;
};

export type UseModelSelectionInput = {
  agentSessionData: Serialized<AgentSession> | undefined;
  agents: Serialized<Agent>[] | undefined;
  isAgentSessionLoading?: boolean;
  initialAgentId?: string;
};

const EMPTY_SELECTION: ModelSelection = { agentId: "" };

export function useModelSelection({
  agentSessionData,
  agents,
  isAgentSessionLoading = false,
  initialAgentId,
}: UseModelSelectionInput) {
  const restored = useMemo<RestoredSelection | null>(() => {
    if (isAgentSessionLoading) return null;
    if (agentSessionData?.agentId && agents === undefined) return null;
    if (!agentSessionData && agents === undefined) return null;

    if (
      initialAgentId &&
      !agentSessionData?.agentId &&
      agents?.some((agent) => agent.id === initialAgentId)
    ) {
      return { agentId: initialAgentId };
    }

    return resolveRestoredSelection({
      agentSessionData,
      agents: agents ?? [],
      initialAgentId,
    });
  }, [agentSessionData, agents, isAgentSessionLoading, initialAgentId]);

  // why: memoised, so consumers see one identity per actual selection
  const selection = useMemo<ModelSelection>(
    () => restored ?? EMPTY_SELECTION,
    [restored],
  );
  const isResolved = restored !== null;

  return { selection, isResolved };
}
