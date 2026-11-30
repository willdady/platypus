import {
  FileArchiveIcon,
  FileAudioIcon,
  FileCodeIcon,
  FileIcon,
  FileImageIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FileVideoIcon,
  type LucideIcon,
} from "lucide-react";

export type FileKind =
  | "document"
  | "spreadsheet"
  | "code"
  | "archive"
  | "audio"
  | "video"
  | "image"
  | "other";

// why: the download route says octet-stream for everything, so kinds go by extension
const EXTENSIONS: Array<[FileKind, string[]]> = [
  ["image", ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"]],
  ["spreadsheet", ["csv", "tsv", "xls", "xlsx", "ods"]],
  ["document", ["txt", "md", "pdf", "doc", "docx", "rtf", "odt", "log"]],
  ["archive", ["zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar"]],
  ["audio", ["mp3", "wav", "ogg", "flac", "m4a"]],
  ["video", ["mp4", "mov", "webm", "mkv", "avi"]],
  [
    "code",
    [
      "json",
      "js",
      "ts",
      "tsx",
      "jsx",
      "py",
      "html",
      "css",
      "xml",
      "yaml",
      "yml",
      "sh",
      "sql",
    ],
  ],
];

const KIND_BY_EXTENSION = new Map<string, FileKind>();
for (const [kind, extensions] of EXTENSIONS) {
  for (const extension of extensions) {
    KIND_BY_EXTENSION.set(extension, kind);
  }
}

const ICONS: Record<FileKind, LucideIcon> = {
  document: FileTextIcon,
  spreadsheet: FileSpreadsheetIcon,
  code: FileCodeIcon,
  archive: FileArchiveIcon,
  audio: FileAudioIcon,
  video: FileVideoIcon,
  image: FileImageIcon,
  other: FileIcon,
};

export const FILE_KIND_ICONS = ICONS;

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
}

export function fileKindOfExtension(extension: string): FileKind {
  return KIND_BY_EXTENSION.get(extension) ?? "other";
}

export function fileKind(name: string): FileKind {
  return fileKindOfExtension(extensionOf(name));
}

export function fileKindIcon(kind: FileKind): LucideIcon {
  return ICONS[kind];
}

const LABELS: Record<FileKind, string> = {
  document: "Document",
  spreadsheet: "Spreadsheet",
  code: "Code",
  archive: "Archive",
  audio: "Audio",
  video: "Video",
  image: "Image",
  other: "File",
};

// why: a raw media type is too long for a chip, and the extension only wins when it names the classified kind
const MEDIA_TYPE_LABELS: Record<string, string> = {
  "application/pdf": "PDF",
  "text/csv": "CSV",
  "text/tab-separated-values": "TSV",
  "application/json": "JSON",
  "text/json": "JSON",
  "application/zip": "ZIP",
  "application/gzip": "GZIP",
  "application/x-tar": "TAR",
  "application/rtf": "RTF",
  "text/rtf": "RTF",
  "application/msword": "DOC",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "DOCX",
  "application/vnd.ms-excel": "XLS",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "XLSX",
};

export function fileKindLabel(
  kind: FileKind,
  filename?: string,
  mediaType?: string,
): string {
  const extension = filename ? extensionOf(filename) : "";
  if (extension && KIND_BY_EXTENSION.get(extension) === kind) {
    return extension.toUpperCase();
  }
  const base = mediaType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (!extension && Object.hasOwn(MEDIA_TYPE_LABELS, base)) {
    return MEDIA_TYPE_LABELS[base];
  }
  return LABELS[kind];
}
