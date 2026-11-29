import type { AttachmentKind } from "@/lib/message-parts";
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

const ICONS: Record<AttachmentKind, LucideIcon> = {
  document: FileTextIcon,
  spreadsheet: FileSpreadsheetIcon,
  code: FileCodeIcon,
  archive: FileArchiveIcon,
  audio: FileAudioIcon,
  video: FileVideoIcon,
  image: FileImageIcon,
  other: FileIcon,
};

export type AttachmentIconProps = {
  kind: AttachmentKind;
  className?: string;
};

export function AttachmentIcon({ kind, className }: AttachmentIconProps) {
  const Icon = ICONS[kind];
  return <Icon aria-hidden="true" className={className} />;
}
