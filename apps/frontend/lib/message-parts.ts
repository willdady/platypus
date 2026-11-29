import type { FileUIPart, TextUIPart } from "ai";
import type { SandboxUpload } from "@platypus/schemas";

// why: not UIMessage["parts"] — that union is generic over a Chat's tools and data parts
type UnknownPart = { type: string; [key: string]: unknown };

export const ATTACHMENTS_ONLY_TEXT = "Sent with attachments";

export function isImageAttachment(
  part: Pick<FileUIPart, "mediaType" | "url">,
): boolean {
  return Boolean(part.mediaType?.startsWith("image/") && part.url);
}

export type AttachmentKind =
  | "document"
  | "spreadsheet"
  | "code"
  | "archive"
  | "audio"
  | "video"
  | "image"
  | "other";

const MEDIA_TYPE_KINDS: Record<string, AttachmentKind> = {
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

const EXTENSION_KINDS: Record<string, AttachmentKind> = {
  pdf: "document",
  txt: "document",
  md: "document",
  rtf: "document",
  doc: "document",
  docx: "document",
  odt: "document",
  csv: "spreadsheet",
  tsv: "spreadsheet",
  xls: "spreadsheet",
  xlsx: "spreadsheet",
  ods: "spreadsheet",
  json: "code",
  xml: "code",
  yaml: "code",
  yml: "code",
  js: "code",
  ts: "code",
  py: "code",
  sql: "code",
  html: "code",
  css: "code",
  sh: "code",
  zip: "archive",
  tar: "archive",
  gz: "archive",
  "7z": "archive",
  rar: "archive",
  mp3: "audio",
  wav: "audio",
  ogg: "audio",
  flac: "audio",
  m4a: "audio",
  mp4: "video",
  mov: "video",
  webm: "video",
  mkv: "video",
  avi: "video",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  svg: "image",
  bmp: "image",
  ico: "image",
};

export function attachmentKind(
  part: Pick<FileUIPart, "mediaType" | "filename">,
): AttachmentKind {
  const mediaType =
    part.mediaType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";

  if (mediaType.startsWith("audio/")) return "audio";
  if (mediaType.startsWith("video/")) return "video";
  if (mediaType.startsWith("image/")) return "image";

  const mediaKind = Object.hasOwn(MEDIA_TYPE_KINDS, mediaType)
    ? MEDIA_TYPE_KINDS[mediaType]
    : undefined;
  if (mediaKind) return mediaKind;

  const extension = /\.([^.]+)$/.exec(part.filename ?? "")?.[1]?.toLowerCase();
  if (extension && Object.hasOwn(EXTENSION_KINDS, extension)) {
    return EXTENSION_KINDS[extension];
  }
  return "other";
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
