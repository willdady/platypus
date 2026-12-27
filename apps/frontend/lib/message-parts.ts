import type { FileUIPart, TextUIPart } from "ai";
import { ATTACHMENTS_ONLY_TEXT, type SandboxUpload } from "@platypus/schemas";
import {
  extensionOf,
  fileKindOfExtension,
  type FileKind,
} from "@/lib/file-kind";

export { ATTACHMENTS_ONLY_TEXT };

// why: not UIMessage["parts"] — that union is generic over a Session's tools and data parts
type UnknownPart = { type: string; [key: string]: unknown };

export function isImageAttachment(
  part: Pick<FileUIPart, "mediaType" | "url">,
): boolean {
  return Boolean(part.mediaType?.startsWith("image/") && part.url);
}

const MEDIA_TYPE_KINDS: Record<string, FileKind> = {
  "application/pdf": "document",
  "text/plain": "document",
  "text/markdown": "document",
  "application/rtf": "document",
  "text/rtf": "document",
  "application/msword": "document",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "document",
  "application/vnd.oasis.opendocument.text": "document",
  "text/csv": "spreadsheet",
  "text/tab-separated-values": "spreadsheet",
  "application/vnd.ms-excel": "spreadsheet",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
    "spreadsheet",
  "application/vnd.oasis.opendocument.spreadsheet": "spreadsheet",
  "application/json": "code",
  "text/json": "code",
  "application/xml": "code",
  "text/xml": "code",
  "application/yaml": "code",
  "text/yaml": "code",
  "application/x-yaml": "code",
  "application/javascript": "code",
  "text/javascript": "code",
  "application/typescript": "code",
  "text/typescript": "code",
  "text/x-python": "code",
  "application/sql": "code",
  "text/sql": "code",
  "text/html": "code",
  "text/css": "code",
  "application/x-sh": "code",
  "application/x-shellscript": "code",
  "text/x-shellscript": "code",
  "application/zip": "archive",
  "application/x-zip-compressed": "archive",
  "application/x-tar": "archive",
  "application/gzip": "archive",
  "application/x-gzip": "archive",
  "application/x-7z-compressed": "archive",
  "application/vnd.rar": "archive",
  "application/x-rar-compressed": "archive",
};

export function attachmentKind(
  part: Pick<FileUIPart, "mediaType" | "filename">,
): FileKind {
  const mediaType =
    part.mediaType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";

  if (mediaType.startsWith("audio/")) return "audio";
  if (mediaType.startsWith("video/")) return "video";
  if (mediaType.startsWith("image/")) return "image";

  const mediaKind = Object.hasOwn(MEDIA_TYPE_KINDS, mediaType)
    ? MEDIA_TYPE_KINDS[mediaType]
    : undefined;
  if (mediaKind) return mediaKind;

  return fileKindOfExtension(extensionOf(part.filename ?? ""));
}

export function messageText(parts: readonly UnknownPart[] | undefined): string {
  return (parts ?? [])
    .filter((part): part is TextUIPart => part.type === "text")
    .map((part) => part.text)
    .join("");
}

export function messageAttachments(
  parts: readonly UnknownPart[] | undefined,
): FileUIPart[] {
  return (parts ?? []).filter(
    (part): part is FileUIPart => part.type === "file",
  );
}

export function messageSandboxUploads(
  parts: readonly UnknownPart[] | undefined,
): SandboxUpload[] {
  return (parts ?? [])
    .filter((part) => part.type === "data-sandbox-upload")
    .map((part) => part.data as SandboxUpload);
}

export function isAttachmentsOnlyMessage(
  parts: readonly UnknownPart[] | undefined,
  role: string = "user",
): boolean {
  return (
    role === "user" &&
    messageHasAttachments(parts) &&
    messageText(parts) === ATTACHMENTS_ONLY_TEXT
  );
}

export function messageDisplayText(
  parts: readonly UnknownPart[] | undefined,
  role: string = "user",
): string {
  return isAttachmentsOnlyMessage(parts, role) ? "" : messageText(parts);
}

export function messageHasAttachments(
  parts: readonly UnknownPart[] | undefined,
): boolean {
  return (
    messageAttachments(parts).length > 0 ||
    messageSandboxUploads(parts).length > 0
  );
}

export function isToolPendingState(state: string): boolean {
  return state === "input-streaming" || state === "input-available";
}

export function toolErrorText(part: {
  state: string;
  errorText?: string;
  approval?: { reason?: string };
}): string | undefined {
  return (
    part.errorText ??
    (part.state === "output-denied" ? part.approval?.reason : undefined)
  );
}

type ToolFailurePart = {
  state: string;
  errorText?: string;
  approval?: { approved?: boolean; reason?: string };
  output?: unknown;
};

export type ToolFailure = {
  status: "output-denied" | "output-error";
  errorText?: string;
};

function outputErrorText(output: unknown): string | undefined {
  if (typeof output !== "object" || output === null || !("error" in output)) {
    return undefined;
  }
  const error = (output as { error?: unknown }).error;
  return typeof error === "string" ? error : undefined;
}

// why: one answer for errorText, backend output.error and denied calls
export function toolFailure(part: ToolFailurePart): ToolFailure | null {
  const approvalDenied =
    part.state === "approval-responded" && part.approval?.approved === false;
  const denied = part.state === "output-denied" || approvalDenied;
  const errorText =
    toolErrorText(part) ??
    (approvalDenied ? part.approval?.reason : undefined) ??
    outputErrorText(part.output);
  if (part.state !== "output-error" && !denied && errorText === undefined) {
    return null;
  }
  return {
    status: denied ? "output-denied" : "output-error",
    ...(errorText === undefined ? {} : { errorText }),
  };
}
