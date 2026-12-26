import { ConflictError, NotFoundError } from "../errors.ts";
import type { db, Tx } from "../index.ts";
import { and, eq } from "drizzle-orm";
import {
  agent as agentTable,
  agentSession as agentSessionTable,
  attachment as attachmentTable,
} from "../db/schema.ts";
import { isA2aAgentSession } from "./a2a-task-state.ts";
import { ownedWhere, requireOwned } from "./workspace-resource.ts";

const AGENT_SESSION_READ_ONLY_MESSAGE = "A Trigger run's Session is read-only";

export const A2A_AGENT_SESSION_READ_ONLY_MESSAGE =
  "This Session belongs to an A2A client and can't be changed here";

export const DELEGATED_AGENT_SESSION_READ_ONLY_MESSAGE =
  "This Session belongs to a delegated task and can't be changed here";

export const AGENT_SESSION_NO_AGENT_MESSAGE =
  "This Session has no Agent and cannot be continued";

export const AGENT_SESSION_AGENT_DETACHED_MESSAGE =
  "This Session's Agent is no longer attached to this Workspace";

export const AGENT_SESSION_AGENT_ARCHIVED_MESSAGE =
  "This Session's Agent is archived";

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

export const refuseDelegatedAgentSession = (
  agentSession: { parentAgentSessionId?: string | null } | undefined,
): void => {
  if (agentSession?.parentAgentSessionId != null)
    throw new ConflictError(DELEGATED_AGENT_SESSION_READ_ONLY_MESSAGE);
};

export const refuseUnwritableAgentSession = (
  agentSession: {
    triggerRunId: string | null;
    a2aEndpointId?: string | null;
    parentAgentSessionId?: string | null;
  },
  caller: AgentSessionCaller,
): void => {
  refuseTriggerRunAgentSession(agentSession);
  refuseDelegatedAgentSession(agentSession);
  if (caller === "owner") refuseA2aAgentSession(agentSession);
};

export const requireAgentSessionAgent = (agentSession: {
  agentId: string | null;
}): string => {
  if (!agentSession.agentId)
    throw new ConflictError(AGENT_SESSION_NO_AGENT_MESSAGE);
  return agentSession.agentId;
};

export type AgentSessionAgentState = "detached" | "archived" | null;

// why: a shared Agent is detached from a Workspace once its Attachment is gone, and stays detached even when archived
export const agentSessionAgentState = async (
  database: typeof db | Tx,
  agentSession: { agentId: string },
  workspaceId: string,
): Promise<AgentSessionAgentState> => {
  const [agent] = await database
    .select({
      workspaceId: agentTable.workspaceId,
      archivedAt: agentTable.archivedAt,
    })
    .from(agentTable)
    .where(eq(agentTable.id, agentSession.agentId))
    .limit(1);
  if (!agent) return null;
  if (agent.workspaceId != null) {
    if (agent.workspaceId !== workspaceId) return null;
    return agent.archivedAt != null ? "archived" : null;
  }
  const [attached] = await database
    .select({ id: attachmentTable.id })
    .from(attachmentTable)
    .where(
      and(
        eq(attachmentTable.workspaceId, workspaceId),
        eq(attachmentTable.resourceType, "agent"),
        eq(attachmentTable.resourceId, agentSession.agentId),
      ),
    )
    .limit(1);
  if (!attached) return "detached";
  return agent.archivedAt != null ? "archived" : null;
};

export const refuseAgentSessionAgentState = async (
  database: typeof db | Tx,
  agentSession: { agentId: string },
  workspaceId: string,
): Promise<void> => {
  const state = await agentSessionAgentState(
    database,
    agentSession,
    workspaceId,
  );
  if (state === "detached") {
    throw new ConflictError(AGENT_SESSION_AGENT_DETACHED_MESSAGE);
  }
  if (state === "archived") {
    throw new ConflictError(AGENT_SESSION_AGENT_ARCHIVED_MESSAGE);
  }
};

export const requireWritableAgentSession = async (
  database: typeof db | Tx,
  ref: { id: string; workspaceId: string },
) => {
  const agentSession = await requireOwned(database, "agentSession", ref);
  await refuseAgentSessionAgentState(database, agentSession, ref.workspaceId);
  refuseUnwritableAgentSession(agentSession, "owner");
  return agentSession;
};

export const requireDeletableAgentSession = async (
  database: typeof db | Tx,
  ref: { id: string; workspaceId: string },
) => {
  // why: delete holds the parent Session row, so a Task starting at the same moment either waits or blocks the delete
  const [agentSession] = await database
    .select()
    .from(agentSessionTable)
    .where(ownedWhere("agentSession", ref))
    .for("update")
    .limit(1);
  if (!agentSession) throw new NotFoundError("Session not found");
  refuseTriggerRunAgentSession(agentSession);
  return agentSession;
};
