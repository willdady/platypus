import { and, eq, inArray } from "drizzle-orm";
import { db } from "../index.ts";
import { chatMessage, trigger, triggerRun } from "../db/schema.ts";

export const CHAT_LABEL_PREVIEW_MAX_LENGTH = 40;
export const CHAT_LABEL_FALLBACK = "New chat";

type ChatLabelMessage = { role: string; parts: unknown };

type ChatLabelPart = { type?: unknown; text?: unknown; filename?: unknown };

type TreeRow = {
  id: string;
  parentId: string | null;
  role: "user" | "assistant";
  deletedAt: Date | null;
};

const parseParts = (parts: unknown): ChatLabelPart[] =>
  Array.isArray(parts)
    ? parts.filter(
        (part): part is ChatLabelPart =>
          typeof part === "object" && part !== null,
      )
    : [];

const firstLine = (text: string): string | undefined => {
  const line = text.trim().split(/\r?\n/, 1)[0]?.trim();
  if (line) return line;
  return undefined;
};

const messagePreview = (parts: ChatLabelPart[]): string | undefined => {
  for (const part of parts) {
    if (part.type === "text" && typeof part.text === "string") {
      const line = firstLine(part.text);
      if (line) return line;
    }
  }
  for (const part of parts) {
    if (part.type === "file" && typeof part.filename === "string") {
      const name = part.filename.trim();
      if (name) return name;
    }
  }
  return undefined;
};

const cutPreview = (value: string): string => {
  const chars = Array.from(value);
  if (chars.length <= CHAT_LABEL_PREVIEW_MAX_LENGTH) return value;
  return `${chars
    .slice(0, CHAT_LABEL_PREVIEW_MAX_LENGTH - 1)
    .join("")
    .trimEnd()}…`;
};

export const chatDateLabel = (createdAt: Date): string =>
  createdAt.toISOString().slice(0, 10);

export const chatLabelFromParts = ({
  createdAt,
  parts,
}: {
  createdAt: Date;
  parts: unknown;
}): string => {
  const preview = messagePreview(parseParts(parts));
  return `${chatDateLabel(createdAt)} · ${cutPreview(preview ?? CHAT_LABEL_FALLBACK)}`;
};

export const chatLabelFromMessages = ({
  createdAt,
  messages,
}: {
  createdAt: Date;
  messages: ChatLabelMessage[];
}): string => {
  const firstUser = messages.find((message) => message.role === "user");
  return chatLabelFromParts({ createdAt, parts: firstUser?.parts });
};

export const triggerChatLabel = ({
  triggerName,
  startedAt,
}: {
  triggerName: string;
  startedAt: Date;
}): string =>
  `${triggerName} · ${startedAt.toISOString().slice(0, 16).replace("T", " ")} UTC`;

export type ChatLabelSource = {
  id: string;
  activeLeafId: string | null;
  createdAt: Date;
  triggerLabel?: { triggerName: string; startedAt?: Date | null } | null;
};

const triggerLabelOf = (
  info: { triggerName: string; startedAt?: Date | null },
  createdAt: Date,
): string =>
  triggerChatLabel({
    triggerName: info.triggerName,
    startedAt: info.startedAt ?? createdAt,
  });

const firstUserMessageId = (
  nodes: Map<string, TreeRow>,
  activeLeafId: string | null,
): string | undefined => {
  if (!activeLeafId) return undefined;
  const path: string[] = [];
  const seen = new Set<string>();
  for (
    let node = nodes.get(activeLeafId);
    node && !seen.has(node.id);
    node = node.parentId ? nodes.get(node.parentId) : undefined
  ) {
    seen.add(node.id);
    if (!node.deletedAt) path.push(node.id);
  }
  path.reverse();
  for (const id of path) {
    if (nodes.get(id)?.role === "user") return id;
  }
  return undefined;
};

// why: reads only the tree structure and the first User message's parts, never whole Transcripts
export const loadChatLabels = async (
  chats: ChatLabelSource[],
): Promise<Map<string, string>> => {
  const labels = new Map<string, string>();
  const needsMessageLabel = chats.filter((chat) => !chat.triggerLabel);
  for (const chat of chats) {
    if (chat.triggerLabel) {
      labels.set(chat.id, triggerLabelOf(chat.triggerLabel, chat.createdAt));
    }
  }
  if (needsMessageLabel.length === 0) return labels;

  const chatIds = needsMessageLabel.map((chat) => chat.id);
  const treeRows = await db
    .select({
      chatId: chatMessage.chatId,
      id: chatMessage.id,
      parentId: chatMessage.parentId,
      role: chatMessage.role,
      deletedAt: chatMessage.deletedAt,
    })
    .from(chatMessage)
    .where(inArray(chatMessage.chatId, chatIds));

  const nodesByChat = new Map<string, Map<string, TreeRow>>();
  for (const row of treeRows) {
    let nodes = nodesByChat.get(row.chatId);
    if (!nodes) {
      nodes = new Map<string, TreeRow>();
      nodesByChat.set(row.chatId, nodes);
    }
    nodes.set(row.id, row);
  }

  const firstIds = new Map<string, string>();
  const emptyNodes = new Map<string, TreeRow>();
  for (const chat of needsMessageLabel) {
    const id = firstUserMessageId(
      nodesByChat.get(chat.id) ?? emptyNodes,
      chat.activeLeafId,
    );
    if (id) firstIds.set(chat.id, id);
  }

  const partsByChat = new Map<string, Map<string, unknown>>();
  const wantedIds = [...new Set(firstIds.values())];
  if (wantedIds.length > 0) {
    const partRows = await db
      .select({
        chatId: chatMessage.chatId,
        id: chatMessage.id,
        parts: chatMessage.parts,
      })
      .from(chatMessage)
      .where(
        and(
          inArray(chatMessage.chatId, chatIds),
          inArray(chatMessage.id, wantedIds),
        ),
      );
    for (const row of partRows) {
      let byId = partsByChat.get(row.chatId);
      if (!byId) {
        byId = new Map();
        partsByChat.set(row.chatId, byId);
      }
      byId.set(row.id, row.parts);
    }
  }

  for (const chat of needsMessageLabel) {
    const id = firstIds.get(chat.id);
    const parts = id ? partsByChat.get(chat.id)?.get(id) : undefined;
    labels.set(
      chat.id,
      chatLabelFromParts({
        createdAt: chat.createdAt,
        parts,
      }),
    );
  }
  return labels;
};

export const triggerLabelForRun = async (
  triggerRunId: string,
): Promise<{
  triggerName: string;
  startedAt: Date | null | undefined;
} | null> => {
  const [row] = await db
    .select({
      triggerName: trigger.name,
      startedAt: triggerRun.startedAt,
    })
    .from(triggerRun)
    .innerJoin(trigger, eq(trigger.id, triggerRun.triggerId))
    .where(eq(triggerRun.id, triggerRunId))
    .limit(1);
  return row ?? null;
};

export const chatLabelForLoaded = async ({
  chat,
  messages,
}: {
  chat: { createdAt: Date; triggerRunId: string | null };
  messages: ChatLabelMessage[];
}): Promise<string> => {
  if (chat.triggerRunId) {
    const info = await triggerLabelForRun(chat.triggerRunId);
    if (info) return triggerLabelOf(info, chat.createdAt);
  }
  return chatLabelFromMessages({ createdAt: chat.createdAt, messages });
};

export const chatLabelFromLookup = (
  labels: ReadonlyMap<string, string>,
  chat: { id: string; createdAt: Date },
): string =>
  labels.get(chat.id) ??
  chatLabelFromParts({ createdAt: chat.createdAt, parts: [] });
