import { isToolUIPart, validateUIMessages } from "ai";
import { sandboxUploadSchema } from "@platypus/schemas";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db, type Tx } from "../index.ts";
import { agentSession, agentSessionMessage } from "../db/schema.ts";
import { ConflictError, NotFoundError, ValidationError } from "../errors.ts";
import type { PlatypusUIMessage } from "../types.ts";
import { errorMessage } from "../utils/error-message.ts";
import { notLiveAgentSessionRun } from "../runs/agent-session-run-heartbeat.ts";

export const AGENT_SESSION_BUSY_MESSAGE =
  "A reply is still being written in this Session";

export const AGENT_SESSION_TASK_RUNNING_MESSAGE =
  "A task this Session delegated is still running";

export type AgentSessionTreeNode = { id: string; parentId: string | null };

export type StoredAgentSessionMessage = PlatypusUIMessage & { createdAt: Date };

export type ActivePath = {
  messages: StoredAgentSessionMessage[];
  tree: AgentSessionTreeNode[];
};

export type ActivePathNode = {
  id: string;
  parentId: string | null;
  role: "user" | "assistant";
  deletedAt: Date | null;
  createdAt: Date;
};

const loadTree = (agentSessionId: string) =>
  db
    .select({
      id: agentSessionMessage.id,
      parentId: agentSessionMessage.parentId,
      role: agentSessionMessage.role,
      deletedAt: agentSessionMessage.deletedAt,
      createdAt: agentSessionMessage.createdAt,
    })
    .from(agentSessionMessage)
    .where(eq(agentSessionMessage.agentSessionId, agentSessionId))
    .orderBy(asc(agentSessionMessage.createdAt));

export type ActivePathLink = {
  id: string;
  parentId: string | null;
  deletedAt: Date | null;
};

export const activePathOf = <T extends ActivePathLink>(
  nodes: T[],
  leafId: string | null,
): T[] => {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const path: T[] = [];
  const seen = new Set<string>();
  for (
    let node = leafId ? byId.get(leafId) : undefined;
    node && !seen.has(node.id);
    node = node.parentId ? byId.get(node.parentId) : undefined
  ) {
    seen.add(node.id);
    if (!node.deletedAt) path.unshift(node);
  }
  return path;
};

export const loadActivePathNodes = async (
  agentSessionId: string,
  leafId: string | null,
): Promise<ActivePathNode[]> =>
  activePathOf(await loadTree(agentSessionId), leafId);

export const loadActivePathMessages = async (
  agentSessionId: string,
  nodes: readonly ActivePathNode[],
): Promise<StoredAgentSessionMessage[]> => {
  if (nodes.length === 0) return [];
  const rows = await db
    .select({
      id: agentSessionMessage.id,
      role: agentSessionMessage.role,
      parts: agentSessionMessage.parts,
      metadata: agentSessionMessage.metadata,
    })
    .from(agentSessionMessage)
    .where(
      and(
        eq(agentSessionMessage.agentSessionId, agentSessionId),
        inArray(
          agentSessionMessage.id,
          nodes.map((node) => node.id),
        ),
      ),
    );
  const rowById = new Map(rows.map((row) => [row.id, row]));
  return nodes.map((node) => {
    const row = rowById.get(node.id);
    if (!row) throw new Error(`Message '${node.id}' on the path was not read`);
    const { metadata, ...message } = row;
    // why: absent rather than null, the shape a streamed message has
    return {
      ...message,
      createdAt: node.createdAt,
      ...(metadata == null ? {} : { metadata }),
    };
  });
};

export const loadActivePath = async (
  agentSessionId: string,
  leafId: string | null,
): Promise<ActivePath> =>
  pathThrough(agentSessionId, await loadTree(agentSessionId), leafId);

const pathThrough = async (
  agentSessionId: string,
  nodes: Awaited<ReturnType<typeof loadTree>>,
  leafId: string | null,
): Promise<ActivePath> => {
  const path = activePathOf(nodes, leafId);
  return {
    messages: await loadActivePathMessages(agentSessionId, path),
    tree: nodes
      .filter((node) => !node.deletedAt)
      .map(({ id, parentId }) => ({ id, parentId })),
  };
};

const findMessage = async (agentSessionId: string, id: string) => {
  const [row] = await db
    .select({
      id: agentSessionMessage.id,
      parentId: agentSessionMessage.parentId,
      role: agentSessionMessage.role,
      deletedAt: agentSessionMessage.deletedAt,
    })
    .from(agentSessionMessage)
    .where(
      and(
        eq(agentSessionMessage.agentSessionId, agentSessionId),
        eq(agentSessionMessage.id, id),
      ),
    )
    .limit(1);
  return row;
};

export type TurnTarget =
  | {
      trigger: "submit";
      message: { id: string; role: "user"; parts: unknown[] };
      parentId: string | null;
    }
  | { trigger: "regenerate-message"; messageId: string }
  | {
      trigger: "respond-to-approvals";
      messageId: string;
      responses: { approvalId: string; approved: boolean }[];
    }
  | { trigger: "automatic"; parentId: string | null };

export type ResolvedTurn = {
  messages: PlatypusUIMessage[];
  message?: PlatypusUIMessage;
  parentId: string | null;
  // why: the id a cancel names this turn by, the user message the run belongs to
  turnId?: string;
  answered: PlatypusUIMessage[];
};

export const USER_DENIED_REASON = "The User denied this call.";

export const MOVED_ON_REASON =
  "The User sent a new message instead of answering this approval request, so the call was not run.";

const pendingApprovalIds = (message: PlatypusUIMessage): string[] =>
  message.parts.flatMap((part) =>
    isToolUIPart(part) && part.state === "approval-requested"
      ? [part.approval.id]
      : [],
  );

export const awaitsApproval = (
  message: Pick<PlatypusUIMessage, "parts">,
): boolean => pendingApprovalIds(message as PlatypusUIMessage).length > 0;

export const stillAwaits = (
  stored: PlatypusUIMessage["parts"],
  answered: PlatypusUIMessage,
): boolean => {
  const pending = pendingApprovalIds({ ...answered, parts: stored });
  const responded = new Set(
    answered.parts.flatMap((part) =>
      isToolUIPart(part) && part.state === "approval-responded"
        ? [part.approval.id]
        : [],
    ),
  );
  return pending.length > 0 && pending.every((id) => responded.has(id));
};

const answerApprovals = (
  message: PlatypusUIMessage,
  answer: (approvalId: string) => { approved: boolean; reason?: string },
): PlatypusUIMessage => ({
  ...message,
  parts: message.parts.map((part) =>
    isToolUIPart(part) && part.state === "approval-requested"
      ? {
          ...part,
          state: "approval-responded",
          approval: { ...part.approval, ...answer(part.approval.id) },
        }
      : part,
  ),
});

const denyUnanswered = (
  messages: PlatypusUIMessage[],
): { messages: PlatypusUIMessage[]; answered: PlatypusUIMessage[] } => {
  const answered: PlatypusUIMessage[] = [];
  return {
    messages: messages.map((message) => {
      if (pendingApprovalIds(message).length === 0) return message;
      const denied = answerApprovals(message, () => ({
        approved: false,
        reason: MOVED_ON_REASON,
      }));
      answered.push(denied);
      return denied;
    }),
    answered,
  };
};

export const resolveTurn = async ({
  agentSessionId,
  owned,
  activeLeafId = null,
  request,
}: {
  agentSessionId: string;
  owned: boolean;
  activeLeafId?: string | null;
  request: TurnTarget;
}): Promise<ResolvedTurn> => {
  if (request.trigger === "automatic") {
    if (!owned) {
      throw new ConflictError(
        "Only the User's own Session can start an automatic Turn",
      );
    }
    if (
      request.parentId !== null &&
      !(await findMessage(agentSessionId, request.parentId))
    ) {
      throw new NotFoundError(`Message '${request.parentId}' not found`);
    }
    const { messages } = await loadActivePath(agentSessionId, request.parentId);
    return {
      messages,
      parentId: request.parentId,
      answered: [],
    };
  }

  if (request.trigger === "respond-to-approvals") {
    const target = owned
      ? await findMessage(agentSessionId, request.messageId)
      : undefined;
    if (
      target?.role !== "assistant" ||
      target.deletedAt ||
      target.id !== activeLeafId
    ) {
      throw new ConflictError(
        "Only the Session's latest reply can have its approvals answered",
      );
    }
    const { messages } = await loadActivePath(agentSessionId, target.id);
    const reply = messages.at(-1);
    if (!reply) throw new Error(`Reply '${target.id}' was not read`);
    const pending = new Set(pendingApprovalIds(reply));
    const answers = new Map(
      request.responses.map((r) => [r.approvalId, r.approved]),
    );
    if (
      answers.size !== pending.size ||
      [...answers.keys()].some((id) => !pending.has(id))
    ) {
      throw new ConflictError(
        "Answer every approval this reply is waiting on, and only those",
      );
    }
    const answered = answerApprovals(reply, (id) =>
      answers.get(id)
        ? { approved: true }
        : { approved: false, reason: USER_DENIED_REASON },
    );
    const earlier = denyUnanswered(messages.slice(0, -1));
    return {
      messages: [...earlier.messages, answered],
      parentId: target.id,
      // why: the id currentTurnId reports while the approved reply is the Session's leaf
      turnId: target.parentId ?? undefined,
      answered: [...earlier.answered, answered],
    };
  }

  if (request.trigger === "regenerate-message") {
    const target = owned
      ? await findMessage(agentSessionId, request.messageId)
      : undefined;
    if (target?.role !== "assistant" || target.deletedAt) {
      throw new ConflictError(
        "Only a reply still in the Session can regenerate",
      );
    }
    const parent = target.parentId
      ? await findMessage(agentSessionId, target.parentId)
      : undefined;
    if (parent?.deletedAt) {
      throw new ConflictError(
        "This reply's message is no longer in the Session, so it cannot regenerate",
      );
    }
    if (parent?.role !== "user") {
      throw new ConflictError(
        "Only a reply to one of your messages can regenerate",
      );
    }
    const { messages } = await loadActivePath(agentSessionId, parent.id);
    return {
      ...denyUnanswered(messages),
      parentId: parent.id,
      turnId: parent.id,
    };
  }

  let message: PlatypusUIMessage | undefined;
  try {
    [message] = await validateUIMessages<PlatypusUIMessage>({
      messages: [request.message],
      dataSchemas: { "sandbox-upload": sandboxUploadSchema },
    });
  } catch (error) {
    throw new ValidationError(errorMessage(error));
  }
  if (!message) throw new Error("validateUIMessages returned no message");

  const { parentId } = request;
  if (
    parentId !== null &&
    !(owned && (await findMessage(agentSessionId, parentId)))
  ) {
    throw new NotFoundError(`Message '${parentId}' not found`);
  }
  if (owned && (await findMessage(agentSessionId, message.id))) {
    throw new ConflictError(`Message '${message.id}' already exists`);
  }

  const path = denyUnanswered(
    (await loadActivePath(agentSessionId, parentId)).messages,
  );
  return {
    messages: [...path.messages, message],
    message,
    parentId,
    turnId: message.id,
    answered: path.answered,
  };
};

export const switchActivePath = async (
  agentSessionId: string,
  messageId: string,
): Promise<ActivePath> => {
  const nodes = await loadTree(agentSessionId);

  const target = nodes.find((node) => node.id === messageId);
  if (!target || target.deletedAt) {
    throw new NotFoundError(`Message '${messageId}' not found`);
  }

  const childrenOf = Map.groupBy(nodes, (node) => node.parentId);
  let leaf = target;
  const under = [target];
  for (let parent = under.pop(); parent; parent = under.pop()) {
    for (const node of childrenOf.get(parent.id) ?? []) {
      under.push(node);
      if (!node.deletedAt && node.createdAt >= leaf.createdAt) leaf = node;
    }
  }

  // why: the liveness guard must be part of the write, not the route's preceding read; a turn claiming in between must win and reject the switch
  const switched = await db
    .update(agentSession)
    .set({ activeLeafId: leaf.id })
    .where(and(eq(agentSession.id, agentSessionId), notLiveAgentSessionRun()))
    .returning({ id: agentSession.id });
  if (switched.length === 0)
    throw new ConflictError(AGENT_SESSION_BUSY_MESSAGE);
  return pathThrough(agentSessionId, nodes, leaf.id);
};

export const deletedMessageIds = async (
  tx: Tx,
  agentSessionId: string,
): Promise<Set<string>> => {
  const rows = await tx
    .select({ id: agentSessionMessage.id })
    .from(agentSessionMessage)
    .where(
      and(
        eq(agentSessionMessage.agentSessionId, agentSessionId),
        isNotNull(agentSessionMessage.deletedAt),
      ),
    );
  return new Set(rows.map((row) => row.id));
};

export const deleteMessage = async (
  agentSessionId: string,
  messageId: string,
): Promise<void> => {
  if (!(await findMessage(agentSessionId, messageId))) {
    throw new NotFoundError(`Message '${messageId}' not found`);
  }
  await db.transaction(async (tx) => {
    // why: a turn claims by updating this row, so the lock makes the delete see the claim or finish before it
    const [idle] = await tx
      .select({ id: agentSession.id })
      .from(agentSession)
      .where(and(eq(agentSession.id, agentSessionId), notLiveAgentSessionRun()))
      .for("update");
    if (!idle) throw new ConflictError(AGENT_SESSION_BUSY_MESSAGE);
    await tx
      .update(agentSessionMessage)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(agentSessionMessage.agentSessionId, agentSessionId),
          eq(agentSessionMessage.id, messageId),
          isNull(agentSessionMessage.deletedAt),
        ),
      );
  });
};
