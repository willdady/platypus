import { formatDate, type DateFormatOptions } from "./format-date";

type ChatLabelLike = {
  labelText?: string;
  label?: string;
  createdAt: Date | string | number;
};

// why: the API sends normal labels' text separately from the date; a Trigger run's complete label has no date added
export function chatLabel(
  chat: ChatLabelLike,
  locale?: string,
  options?: DateFormatOptions,
): string {
  if (chat.labelText === undefined) return chat.label ?? "New chat";
  const createdAt = new Date(chat.createdAt);
  if (Number.isNaN(createdAt.getTime())) return chat.labelText;
  return `${formatDate(createdAt, locale, options)} · ${chat.labelText}`;
}
