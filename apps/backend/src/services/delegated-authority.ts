import { and, eq } from "drizzle-orm";
import {
  a2aEndpoint as a2aEndpointTable,
  a2aToken as a2aTokenTable,
  agentSession as agentSessionTable,
  agentSessionTurn as agentSessionTurnTable,
  trigger as triggerTable,
  triggerRun as triggerRunTable,
  user as userTable,
  workspace as workspaceTable,
} from "../db/schema.ts";
import { ConflictError } from "../errors.ts";
import type { AgentChain, RunSource } from "../event-causation.ts";
import { db } from "../index.ts";
import {
  workspaceScopeForA2a,
  workspaceScopeForSubAgent,
  workspaceScopeForTrigger,
  type WorkspaceScope,
} from "../scope.ts";
import { PARENT_AGENT_SESSION_GONE_MESSAGE } from "./agent-session-write-guard.ts";

export type DelegatedAuthority = {
  // why: its subAgent principal is what makes a Turn unattended and unable to delegate, search past Sessions or change facts
  scope: WorkspaceScope;
  includeMemories: boolean;
  runSource: RunSource;
  // why: loop protection's chain up to the parent; the Turn adds its own Agent
  causingAgentIds: AgentChain;
  originatingTriggerId?: string;
};

type Root = {
  scope: WorkspaceScope;
  includeMemories: boolean;
  runSource?: RunSource;
  originatingTriggerId?: string;
};

const loadParent = async (
  parentAgentSessionId: string,
  parentTurnId: string | undefined,
) => {
  const [parent] = await db
    .select({
      agentId: agentSessionTable.agentId,
      parentAgentSessionId: agentSessionTable.parentAgentSessionId,
      triggerRunId: agentSessionTable.triggerRunId,
      a2aEndpointId: agentSessionTable.a2aEndpointId,
      workspaceId: agentSessionTable.workspaceId,
      organizationId: workspaceTable.organizationId,
      ownerUserId: workspaceTable.ownerId,
      ownerName: userTable.name,
      trigger: {
        id: triggerTable.id,
        includeMemories: triggerTable.includeMemories,
      },
      endpoint: {
        id: a2aEndpointTable.id,
        enabled: a2aEndpointTable.enabled,
        includeMemories: a2aEndpointTable.includeMemories,
      },
      token: { id: a2aTokenTable.id, name: a2aTokenTable.name },
      turn: {
        causingAgentIds: agentSessionTurnTable.causingAgentIds,
        originatingTriggerId: agentSessionTurnTable.originatingTriggerId,
      },
    })
    .from(agentSessionTable)
    .innerJoin(
      workspaceTable,
      eq(workspaceTable.id, agentSessionTable.workspaceId),
    )
    .innerJoin(userTable, eq(userTable.id, workspaceTable.ownerId))
    .leftJoin(
      triggerRunTable,
      eq(triggerRunTable.id, agentSessionTable.triggerRunId),
    )
    .leftJoin(triggerTable, eq(triggerTable.id, triggerRunTable.triggerId))
    .leftJoin(
      a2aEndpointTable,
      eq(a2aEndpointTable.id, agentSessionTable.a2aEndpointId),
    )
    .leftJoin(a2aTokenTable, eq(a2aTokenTable.id, agentSessionTable.a2aTokenId))
    .leftJoin(
      agentSessionTurnTable,
      and(
        eq(agentSessionTurnTable.agentSessionId, agentSessionTable.id),
        eq(agentSessionTurnTable.id, parentTurnId ?? ""),
      ),
    )
    .where(eq(agentSessionTable.id, parentAgentSessionId))
    .limit(1);
  if (!parent) throw new ConflictError(PARENT_AGENT_SESSION_GONE_MESSAGE);
  return parent;
};

const rootOf = (parent: Awaited<ReturnType<typeof loadParent>>): Root => {
  if (parent.parentAgentSessionId) {
    throw new ConflictError("A delegated task can't delegate");
  }
  if (parent.a2aEndpointId) {
    const { endpoint, token } = parent;
    if (!endpoint) {
      throw new ConflictError(
        "The A2A endpoint this task was asked for through no longer exists",
      );
    }
    if (!endpoint.enabled) {
      throw new ConflictError(
        "The A2A endpoint this task was asked for through is disabled",
      );
    }
    if (!token) {
      throw new ConflictError(
        "The A2A client that asked for this task no longer has access",
      );
    }
    return {
      scope: workspaceScopeForA2a({
        ...parent,
        endpointId: endpoint.id,
        tokenId: token.id,
        tokenName: token.name,
      }),
      includeMemories: endpoint.includeMemories,
    };
  }
  if (parent.triggerRunId) {
    const { trigger } = parent;
    if (!trigger) {
      throw new ConflictError("The Trigger behind this task no longer exists");
    }
    return {
      scope: workspaceScopeForTrigger({ ...parent, triggerId: trigger.id }),
      includeMemories: trigger.includeMemories,
      runSource: { kind: "triggerRun", triggerRunId: parent.triggerRunId },
      originatingTriggerId: trigger.id,
    };
  }
  return {
    scope: {
      principal: {
        kind: "user",
        userId: parent.ownerUserId,
        name: parent.ownerName,
      },
      orgId: parent.organizationId,
      workspaceId: parent.workspaceId,
      isWorkspaceOwner: true,
    },
    includeMemories: true,
    originatingTriggerId: parent.turn?.originatingTriggerId ?? undefined,
  };
};

// why: read from stored data for every Turn, so one started with no live parent has the limits of whoever began the chain
export const delegatedAuthority = async (
  parentAgentSessionId: string,
  // why: absent under a Trigger run or A2A Session, which keep no Turn record
  parentTurnId?: string,
): Promise<DelegatedAuthority> => {
  const parent = await loadParent(parentAgentSessionId, parentTurnId);
  const { scope, runSource, ...limits } = rootOf(parent);
  return {
    ...limits,
    scope: workspaceScopeForSubAgent(scope, parentAgentSessionId),
    runSource: runSource ?? {
      kind: "agentSession",
      agentSessionId: parentAgentSessionId,
    },
    causingAgentIds: parent.turn?.causingAgentIds ?? [parent.agentId],
  };
};
