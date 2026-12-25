import { ConflictError } from "../errors.ts";
import type { db, Tx } from "../index.ts";
import { isA2aAgentSession } from "./a2a-task-state.ts";
import { requireOwned } from "./workspace-resource.ts";

const AGENT_SESSION_READ_ONLY_MESSAGE = "A Trigger run's Session is read-only";

export const A2A_AGENT_SESSION_READ_ONLY_MESSAGE =
  "This Session belongs to an A2A client and can't be changed here";

export const AGENT_SESSION_NO_AGENT_MESSAGE =
  "This Session has no Agent and cannot be continued";

export const AGENT_SESSION_AGENT_UNAVAILABLE_MESSAGE =
  "This Session's Agent is no longer available in this Workspace and cannot be continued";

export type AgentSessionCaller = "owner" | "a2a";

export const refuseTriggerRunAgentSession = (
  agentSession: { triggerRunId: string | null } | undefined,
): void => {
  if (agentSession?.triggerRunId != null)
    throw new ConflictError(AGENT_SESSION_READ_ONLY_MESSAGE);
};

export const refuseA2aAgentSession = (
  agentSession: { a2aEndpointId?: string | null } | undefined,
): void => {
  if (isA2aAgentSession(agentSession))
    throw new ConflictError(A2A_AGENT_SESSION_READ_ONLY_MESSAGE);
};

export const refuseUnwritableAgentSession = (
  agentSession: {
    triggerRunId: string | null;
    a2aEndpointId?: string | null;
  },
  caller: AgentSessionCaller,
): void => {
  refuseTriggerRunAgentSession(agentSession);
  if (caller === "owner") refuseA2aAgentSession(agentSession);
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
  refuseUnwritableAgentSession(agentSession, "owner");
  return agentSession;
};

export const requireDeletableAgentSession = async (
  database: typeof db | Tx,
  ref: { id: string; workspaceId: string },
) => {
  const agentSession = await requireOwned(database, "agentSession", ref);
  refuseTriggerRunAgentSession(agentSession);
  return agentSession;
};
