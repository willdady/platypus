import { and, eq, sql } from "drizzle-orm";
import {
  agent as agentTable,
  agentSession as agentSessionTable,
  agentSessionMessage as agentSessionMessageTable,
  agentSessionTurn as agentSessionTurnTable,
} from "../db/schema.ts";
import { ConflictError } from "../errors.ts";
import type { db, Tx } from "../index.ts";
import { agentSessionRunIsLive } from "../runs/agent-session-run-heartbeat.ts";
import { activePathOf } from "./agent-session-messages.ts";
import { agentSessionAgentState } from "./agent-session-write-guard.ts";

// why: the User reads these beside the Tool call too, so none names an id
export const CONTINUE_REFUSALS = {
  unknown:
    "You can't continue that Session: this conversation started no Session with that id. Start a new one instead: leave out `sessionId` and give the whole task.",
  otherSubAgent:
    "You can't continue that Session with this Sub-Agent: it belongs to a different one. Name the Sub-Agent it belongs to, or start a new Session: leave out `sessionId` and give the whole task.",
  unusable:
    "You can't continue that Session: its Sub-Agent is archived, detached or no longer assigned to you. Do not retry it.",
  offPath:
    "You can't continue that Session: it holds a request that is not part of this conversation as it stands now, because a message was edited, regenerated or removed. Start a new one instead: leave out `sessionId` and include the context it needs.",
  busy: "You can't continue that Session yet: its Sub-Agent is still working on your earlier request. Wait for that result before you send it anything else.",
  replyEnded:
    "The reply that asked for this has already ended, so the Session was not continued.",
} as const;

export type ContinuedRequest = {
  parentAgentSessionId: string;
  // why: absent under a Trigger run or A2A Session, which keep no Turn record
  parentTurnId?: string;
  // why: the messages the reply being written has sent; its own delegations may not be saved yet
  sentByThisReply: ReadonlySet<string>;
};

// why: a Tool call id can repeat across replies, so requests are counted for each id, not only looked up
const everyRequestIsOnPath = async (
  database: typeof db | Tx,
  agentSessionId: string,
  parent: { id: string; activeLeafId: string | null },
  sentByThisReply: ReadonlySet<string>,
): Promise<boolean> => {
  const nodes = await database
    .select({
      id: agentSessionMessageTable.id,
      parentId: agentSessionMessageTable.parentId,
      deletedAt: agentSessionMessageTable.deletedAt,
      delegated: sql<Record<
        string,
        string
      > | null>`${agentSessionMessageTable.metadata}->'delegatedSessions'`,
    })
    .from(agentSessionMessageTable)
    .where(eq(agentSessionMessageTable.agentSessionId, parent.id));
  const onPath = activePathOf(nodes, parent.activeLeafId).flatMap(
    ({ delegated }) =>
      Object.entries(delegated ?? {}).flatMap(([toolCallId, sessionId]) =>
        sessionId === agentSessionId ? [toolCallId] : [],
      ),
  );
  const requests = await database
    .select({
      messageId: agentSessionTurnTable.messageId,
      toolCallId: agentSessionTurnTable.parentToolCallId,
    })
    .from(agentSessionTurnTable)
    .where(eq(agentSessionTurnTable.agentSessionId, agentSessionId));
  // why: a Session from before Turn records only ever held one request
  if (requests.length === 0) return onPath.length > 0;
  const earlier = requests.filter(
    ({ messageId }) => !messageId || !sentByThisReply.has(messageId),
  );
  return earlier.every(
    ({ toolCallId }) =>
      earlier.filter((other) => other.toolCallId === toolCallId).length <=
      onPath.filter((id) => id === toolCallId).length,
  );
};

// why: the id comes from a model, so only stored data decides; run before the claim to answer early, and inside it, under its locks, to be right
export const requireContinuable = async (
  database: typeof db | Tx,
  {
    agentSessionId,
    agentId,
    workspaceId,
    parentAgentSessionId,
    parentTurnId,
    sentByThisReply,
  }: ContinuedRequest & {
    agentSessionId: string;
    agentId: string;
    workspaceId: string;
  },
  { forUpdate = false } = {},
): Promise<{ activeLeafId: string | null }> => {
  const query = database
    .select({
      agentId: agentSessionTable.agentId,
      status: agentSessionTable.status,
      runHeartbeatAt: agentSessionTable.runHeartbeatAt,
      activeLeafId: agentSessionTable.activeLeafId,
    })
    .from(agentSessionTable)
    .where(
      and(
        eq(agentSessionTable.id, agentSessionId),
        eq(agentSessionTable.workspaceId, workspaceId),
        eq(agentSessionTable.parentAgentSessionId, parentAgentSessionId),
      ),
    );
  const [session] = await (forUpdate ? query.for("update") : query);
  const [parent] = await database
    .select({
      id: agentSessionTable.id,
      status: agentSessionTable.status,
      runClaim: agentSessionTable.runClaim,
      activeLeafId: agentSessionTable.activeLeafId,
      subAgentIds: agentTable.subAgentIds,
    })
    .from(agentSessionTable)
    .innerJoin(agentTable, eq(agentTable.id, agentSessionTable.agentId))
    .where(eq(agentSessionTable.id, parentAgentSessionId));
  if (!session || !parent) throw new ConflictError(CONTINUE_REFUSALS.unknown);

  if (
    !parent.subAgentIds.includes(session.agentId) ||
    (await agentSessionAgentState(database, session, workspaceId)) !== null
  ) {
    throw new ConflictError(CONTINUE_REFUSALS.unusable);
  }
  if (session.agentId !== agentId) {
    throw new ConflictError(CONTINUE_REFUSALS.otherSubAgent);
  }
  // why: once the asking reply has ended, the User may have moved the Active path away from it
  if (
    parentTurnId &&
    (parent.status !== "running" || parent.runClaim !== parentTurnId)
  ) {
    throw new ConflictError(CONTINUE_REFUSALS.replyEnded);
  }
  if (
    !(await everyRequestIsOnPath(
      database,
      agentSessionId,
      parent,
      sentByThisReply,
    ))
  ) {
    throw new ConflictError(CONTINUE_REFUSALS.offPath);
  }
  if (agentSessionRunIsLive(session)) {
    throw new ConflictError(CONTINUE_REFUSALS.busy);
  }
  return { activeLeafId: session.activeLeafId };
};
