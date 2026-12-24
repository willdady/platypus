import { formatDate, type DateFormatOptions } from "./format-date";

type ChatLabelLike = {
  label: string;
  createdAt: Date | string | number;
};

// why: the API's UTC date suits the Chats Tool set; the app shows the viewer's own date, and a Trigger run keeps its name and UTC time
export function chatLabel(
  chat: ChatLabelLike,
  locale?: string,
  options?: DateFormatOptions,
): string {
  const createdAt = new Date(chat.createdAt);
  if (Number.isNaN(createdAt.getTime())) return chat.label;
  const prefix = `${createdAt.toISOString().slice(0, 10)} · `;
  if (!chat.label.startsWith(prefix)) return chat.label;
  return `${formatDate(createdAt, locale, options)} · ${chat.label.slice(prefix.length)}`;
}
