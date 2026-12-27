import type { FileUIPart } from "ai";
import type {
  AgentSessionInboxDelivery,
  AgentSessionInboxKind,
  AgentSessionInboxState,
  PlatypusUIMessage,
  SandboxUpload,
} from "@platypus/schemas";
import {
  ATTACHMENTS_ONLY_TEXT,
  messageAttachments,
  messageSandboxUploads,
  messageText,
} from "./message-parts";
import { builtInCommandOf, skillCommandOf } from "./slash-commands";

export type InboxEntryView = {
  id: string;
  agentSessionId: string;
  position: number;
  kind: AgentSessionInboxKind;
  delivery: AgentSessionInboxDelivery | null;
  parts: PlatypusUIMessage["parts"];
  search: boolean;
  state: AgentSessionInboxState;
  taskAgentSessionId: string | null;
  taskOutcome: string | null;
  createdAt: string;
  updatedAt: string;
};

export type InboxRestore = {
  id: number;
  text: string;
  files: FileUIPart[];
  sandboxUploads: SandboxUpload[];
};

export function inboxEntryDeliveryLabel(
  entry: Pick<InboxEntryView, "delivery">,
): string {
  return entry.delivery === "steer" ? "Waiting for the next step" : "Queued";
}

export function inboxEntrySummary(parts: PlatypusUIMessage["parts"]): string {
  const text = messageText(parts).replace(/\s+/g, " ").trim();
  if (text) return text;
  const fileNames = [
    ...messageAttachments(parts).map((file) => file.filename || "Attachment"),
    ...messageSandboxUploads(parts).map((upload) => upload.path),
  ];
  return fileNames.length > 0 ? fileNames.join(", ") : "Message";
}

export function inboxPartsFromMessage(
  { text, files }: { text: string; files: FileUIPart[] },
  uploads: SandboxUpload[],
): PlatypusUIMessage["parts"] {
  return [
    ...files,
    ...uploads.map((data) => ({
      type: "data-sandbox-upload" as const,
      data,
    })),
    ...(text ? [{ type: "text" as const, text }] : []),
  ] as PlatypusUIMessage["parts"];
}

export function draftFromReturnedEntries(
  entries: readonly Pick<InboxEntryView, "parts">[],
): Omit<InboxRestore, "id"> {
  const texts: string[] = [];
  const files: FileUIPart[] = [];
  const sandboxUploads: SandboxUpload[] = [];
  for (const entry of entries) {
    const text = messageText(entry.parts);
    const placeholder =
      text === ATTACHMENTS_ONLY_TEXT && inboxPartsHaveAttachments(entry.parts);
    if (text.trim() && !placeholder) texts.push(text);
    files.push(...messageAttachments(entry.parts));
    sandboxUploads.push(...messageSandboxUploads(entry.parts));
  }
  return { text: texts.join("\n\n"), files, sandboxUploads };
}

export function partsForInboxEdit(
  parts: PlatypusUIMessage["parts"],
  text: string,
): PlatypusUIMessage["parts"] {
  const nonText = parts.filter((part) => part.type !== "text");
  return text ? [...nonText, { type: "text", text }] : nonText;
}

export function inboxPartsHaveAttachments(
  parts: PlatypusUIMessage["parts"],
): boolean {
  return (
    messageAttachments(parts).length > 0 ||
    messageSandboxUploads(parts).length > 0
  );
}

export function inboxCommandRefusal({
  delivery,
  text,
  hasAttachments,
  skills,
}: {
  delivery: AgentSessionInboxDelivery;
  text: string;
  hasAttachments: boolean;
  skills: readonly { name: string }[];
}): string | null {
  if (delivery === "steer") {
    const builtIn = builtInCommandOf(text);
    if (builtIn) {
      return `Built-in commands like /${builtIn.name} can't be used during a reply.`;
    }
    const skill = skillCommandOf(text, skills);
    if (skill) {
      return `Skill commands like /${skill.name} can't be sent during a reply. Use Queue instead.`;
    }
    return null;
  }
  if (!hasAttachments) {
    const builtIn = builtInCommandOf(text);
    if (builtIn) {
      return `Built-in commands like /${builtIn.name} can't be queued. Stop the reply first or remove the command.`;
    }
  }
  return null;
}

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const platform = navigator.platform || navigator.userAgent || "";
  return /Mac/i.test(platform);
}

export function queueShortcutLabel(): string {
  return isMacPlatform() ? "⌘+Enter" : "Ctrl+Enter";
}
