import { ConflictError } from "../errors.ts";
import type { db, Tx } from "../index.ts";
import { requireOwned } from "./workspace-resource.ts";

const AGENT_SESSION_READ_ONLY_MESSAGE = "A Trigger run's Session is read-only";

export const AGENT_SESSION_NO_AGENT_MESSAGE =
  "This Session has no Agent and cannot be continued";

export const AGENT_SESSION_AGENT_UNAVAILABLE_MESSAGE =
  "This Session's Agent is no longer available in this Workspace and cannot be continued";

export const refuseTriggerRunAgentSession = (
  agentSession: { triggerRunId: string | null } | undefined,
): void => {
  if (agentSession?.triggerRunId != null)
    throw new ConflictError(AGENT_SESSION_READ_ONLY_MESSAGE);
};

export const requireAgentSessionAgent = (agentSession: {
  agentId: string | null;
}): string => {
  if (!agentSession.agentId)
    throw new ConflictError(AGENT_SESSION_NO_AGENT_MESSAGE);
  return agentSession.agentId;
};

export const requireWritableAgentSession = async (
  database: typeof db | Tx,
  ref: { id: string; workspaceId: string },
) => {
  const agentSession = await requireOwned(database, "agentSession", ref);
  refuseTriggerRunAgentSession(agentSession);
  return agentSession;
};
