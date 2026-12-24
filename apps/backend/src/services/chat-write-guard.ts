import { ConflictError } from "../errors.ts";
import type { db, Tx } from "../index.ts";
import { requireOwned } from "./workspace-resource.ts";

const CHAT_READ_ONLY_MESSAGE = "A Trigger run's Chat is read-only";

export const CHAT_NO_AGENT_MESSAGE =
  "This Chat has no Agent and cannot be continued";

export const CHAT_AGENT_UNAVAILABLE_MESSAGE =
  "This Chat's Agent is no longer available in this Workspace and cannot be continued";

export const refuseTriggerRunChat = (
  chat: { triggerRunId: string | null } | undefined,
): void => {
  if (chat?.triggerRunId != null)
    throw new ConflictError(CHAT_READ_ONLY_MESSAGE);
};

export const requireChatAgent = (chat: { agentId: string | null }): string => {
  if (!chat.agentId) throw new ConflictError(CHAT_NO_AGENT_MESSAGE);
  return chat.agentId;
};

export const requireWritableChat = async (
  database: typeof db | Tx,
  ref: { id: string; workspaceId: string },
) => {
  const chat = await requireOwned(database, "chat", ref);
  refuseTriggerRunChat(chat);
  return chat;
};
