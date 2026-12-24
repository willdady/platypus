import { and, count, eq, isNull } from "drizzle-orm";
import { db, type Executor } from "../index.ts";
import { agent as agentTable, chat as chatTable } from "../db/schema.ts";
import { logger } from "../logger.ts";

export const AGENTLESS_CHATS_UPGRADE_DOCS_URL =
  "https://docs.platypus.chat/self-hosting/upgrading#upgrading-to-50";

// why: the one definition of an affected Chat, no Agent row behind it; a detached Shared Agent's row still exists
export const countAffectedChats = async (
  database: Executor = db,
  chatId?: string,
): Promise<number> => {
  const [row] = await database
    .select({ value: count() })
    .from(chatTable)
    .leftJoin(agentTable, eq(agentTable.id, chatTable.agentId))
    .where(
      and(
        isNull(agentTable.id),
        chatId === undefined ? undefined : eq(chatTable.id, chatId),
      ),
    );
  return Number(row?.value ?? 0);
};

export const isAffectedChat = async (
  database: Executor,
  chatId: string,
): Promise<boolean> => (await countAffectedChats(database, chatId)) > 0;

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
