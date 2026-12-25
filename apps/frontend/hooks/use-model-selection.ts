import { useCallback, useMemo, useState } from "react";
import type { Agent, AgentSession } from "@platypus/schemas";
import { decodeSelectionReference } from "@/lib/selection-reference";
import {
  readStoredSelection,
  resolveRestoredSelection,
  writeStoredSelection,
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
  workspaceId: string;
  initialAgentId?: string;
};

const EMPTY_SELECTION: ModelSelection = { agentId: "" };

export function useModelSelection({
  agentSessionData,
  agents,
  isAgentSessionLoading = false,
  workspaceId,
  initialAgentId,
}: UseModelSelectionInput) {
  // why: read once per mount; the Session page remounts when its Workspace changes
  const [storedSelection] = useState(() => readStoredSelection(workspaceId));

  const [chosen, setChosen] = useState<ModelSelection | null>(null);

  const restored = useMemo<RestoredSelection | null>(() => {
    if (isAgentSessionLoading) return null;
    if (agentSessionData?.agentId && agents === undefined) return null;
    if (!agentSessionData && agents === undefined) return null;

    const stored = agentSessionData ? null : storedSelection;

    if (
      initialAgentId &&
      !agentSessionData?.agentId &&
      agents?.some((agent) => agent.id === initialAgentId)
    ) {
      return { agentId: initialAgentId };
    }

    return resolveRestoredSelection({
      agentSessionData,
      storedSelection: stored,
      agents: agents ?? [],
    });
  }, [
    agentSessionData,
    agents,
    isAgentSessionLoading,
    storedSelection,
    initialAgentId,
  ]);

  // why: memoised, so consumers see one identity per actual selection
  const selection = useMemo<ModelSelection>(() => {
    if (chosen) return chosen;
    return restored ? { agentId: restored.agentId } : EMPTY_SELECTION;
  }, [chosen, restored]);
  const isResolved = chosen !== null || restored !== null;

  const handleModelChange = useCallback(
    (value: string) => {
      const decoded = decodeSelectionReference(value);
      if (decoded?.type !== "agent") return;
      setChosen({ agentId: decoded.agentId });
      writeStoredSelection(workspaceId, {
        type: "agent",
        id: decoded.agentId,
      });
    },
    [workspaceId],
  );

  return { selection, isResolved, handleModelChange };
}
