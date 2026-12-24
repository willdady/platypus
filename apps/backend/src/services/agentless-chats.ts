import { count, eq, sql } from "drizzle-orm";
import { db, type Executor } from "../index.ts";
import { agent as agentTable, chat as chatTable } from "../db/schema.ts";
import { logger } from "../logger.ts";

export const AGENTLESS_CHATS_UPGRADE_DOCS_URL =
  "https://docs.platypus.chat/self-hosting/upgrading#upgrading-to-50";

// why: affected means no Agent or an Agent row gone; a detached Shared Agent still exists
export const affectedChatCondition = sql`(${chatTable.agentId} is null or not exists (select 1 from ${agentTable} where ${agentTable.id} = ${chatTable.agentId}))`;

export const countAffectedChats = async (
  database: Executor = db,
): Promise<number> => {
  const [row] = await database
    .select({ value: count() })
    .from(chatTable)
    .where(affectedChatCondition);
  return Number(row?.value ?? 0);
};

export const isAffectedChat = async (
  database: Executor,
  chat: { agentId: string | null },
): Promise<boolean> => {
  if (!chat.agentId) return true;
  const [existing] = await database
    .select({ id: agentTable.id })
    .from(agentTable)
    .where(eq(agentTable.id, chat.agentId))
    .limit(1);
  return !existing;
};

export const warnAboutAffectedChats = async (
  database: Executor = db,
): Promise<void> => {
  try {
    const affectedChats = await countAffectedChats(database);
    if (affectedChats === 0) return;
    logger.warn(
      { affectedChats },
      `${affectedChats} affected Chat${affectedChats === 1 ? "" : "s"} will be deleted when upgrading to 5.0. See ${AGENTLESS_CHATS_UPGRADE_DOCS_URL}`,
    );
  } catch (error) {
    logger.error(
      { error },
      "Could not count Chats affected by the 5.0 upgrade",
    );
  }
};
