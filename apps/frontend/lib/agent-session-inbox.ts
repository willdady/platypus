import type { FileUIPart } from "ai";
import type {
  AgentSessionInboxDelivery,
  AgentSessionInboxKind,
  AgentSessionInboxState,
  PlatypusUIMessage,
  SandboxUpload,
} from "@platypus/schemas";
import {
  messageAttachments,
  messageSandboxUploads,
  messageText,
} from "./message-parts";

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
  entries: readonly InboxEntryView[],
): Omit<InboxRestore, "id"> {
  const texts: string[] = [];
  const files: FileUIPart[] = [];
  const sandboxUploads: SandboxUpload[] = [];
  for (const entry of entries) {
    const text = messageText(entry.parts);
    if (text.trim()) texts.push(text);
    files.push(...messageAttachments(entry.parts));
    sandboxUploads.push(...messageSandboxUploads(entry.parts));
  }
  return { text: texts.join("\n\n"), files, sandboxUploads };
}

async function fetchFileAsDataUrl(url: string): Promise<string> {
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) {
    throw new Error("Couldn't read an attached file.");
  }
  const blob = await response.blob();
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Couldn't read an attached file."));
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("Couldn't read an attached file."));
        return;
      }
      resolve(reader.result);
    };
    reader.readAsDataURL(blob);
  });
}

export function isStoredFileUrl(url: string): boolean {
  if (url.startsWith("data:")) return false;
  try {
    return new URL(url).pathname.includes("/files/");
  } catch {
    return url.includes("/files/");
  }
}

export async function partsForInboxEdit(
  parts: PlatypusUIMessage["parts"],
  text: string,
): Promise<PlatypusUIMessage["parts"]> {
  const nonText = parts.filter((part) => part.type !== "text");
  const resolved = await Promise.all(
    nonText.map(async (part) => {
      if (
        part.type !== "file" ||
        typeof part.url !== "string" ||
        !isStoredFileUrl(part.url)
      ) {
        return part;
      }
      return { ...part, url: await fetchFileAsDataUrl(part.url) };
    }),
  );
  return text ? [...resolved, { type: "text", text }] : resolved;
}

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const platform = navigator.platform || navigator.userAgent || "";
  return /Mac/i.test(platform);
}

export function queueShortcutLabel(): string {
  return isMacPlatform() ? "⌘+Enter" : "Ctrl+Enter";
}
