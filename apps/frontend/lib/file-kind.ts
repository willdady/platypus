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

const EXTENSION_LABELS: Record<string, string> = {
  pdf: "PDF",
  txt: "TXT",
  md: "MD",
  rtf: "RTF",
  doc: "DOC",
  docx: "DOCX",
  odt: "ODT",
  csv: "CSV",
  tsv: "TSV",
  xls: "XLS",
  xlsx: "XLSX",
  ods: "ODS",
  json: "JSON",
  xml: "XML",
  yaml: "YAML",
  yml: "YML",
  js: "JS",
  ts: "TS",
  tsx: "TSX",
  jsx: "JSX",
  py: "PY",
  html: "HTML",
  css: "CSS",
  sh: "SH",
  sql: "SQL",
  zip: "ZIP",
  tar: "TAR",
  gz: "GZ",
  tgz: "TGZ",
  bz2: "BZ2",
  xz: "XZ",
  "7z": "7Z",
  rar: "RAR",
  log: "LOG",
  mp3: "MP3",
  wav: "WAV",
  ogg: "OGG",
  flac: "FLAC",
  m4a: "M4A",
  mp4: "MP4",
  mov: "MOV",
  webm: "WEBM",
  mkv: "MKV",
  avi: "AVI",
  png: "PNG",
  jpg: "JPG",
  jpeg: "JPEG",
  gif: "GIF",
  webp: "WEBP",
  svg: "SVG",
  bmp: "BMP",
  ico: "ICO",
};

// why: a media type like application/vnd.openxmlformats-... is too long for a chip
export function fileKindLabel(kind: FileKind, filename?: string): string {
  const extension = filename ? extensionOf(filename) : "";
  return EXTENSION_LABELS[extension] ?? LABELS[kind];
}
