import { createContext, useContext } from "react";
import type { useOpenAgent } from "@/hooks/use-open-agent";

// why: null outside a Workspace, where a plain link to the Agent does the job
export const OpenAgentContext = createContext<ReturnType<
  typeof useOpenAgent
> | null>(null);

export function useWorkspaceOpenAgent() {
  return useContext(OpenAgentContext);
}
