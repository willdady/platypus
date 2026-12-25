import { useCallback, useMemo, useState } from "react";
import type { Agent, AgentSession } from "@platypus/schemas";
import { decodeSelectionReference } from "@/lib/selection-reference";
import {
  resolveRestoredSelection,
  type RestoredSelection,
  type StoredSelection,
} from "@/lib/restore-selection";
import type { Serialized } from "@/lib/api-write";

function readStoredSelection(key: string): StoredSelection | null {
  try {
    const item = localStorage.getItem(key);
    if (!item) return null;
    const stored = JSON.parse(item) as { value?: StoredSelection } | null;
    return stored?.value ?? null;
  } catch {
    return null;
  }
}

function writeStoredSelection(key: string, value: StoredSelection): void {
  try {
    localStorage.setItem(key, JSON.stringify({ value }));
  } catch {
    // why: nothing to recover and nothing the user could act on
  }
}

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
  const STORAGE_KEY = `platypus:workspace:${workspaceId}:lastSelection`;

  // why: read once per mount; the AgentSession page remounts when its Workspace changes
  const [storedSelection] = useState(() => readStoredSelection(STORAGE_KEY));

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
      writeStoredSelection(STORAGE_KEY, {
        type: "agent",
        id: decoded.agentId,
      });
    },
    [STORAGE_KEY],
  );

  return { selection, isResolved, handleModelChange };
}
