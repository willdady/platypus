import { FILE_KIND_ICONS, type FileKind } from "@/lib/file-kind";

export type AttachmentIconProps = {
  kind: FileKind;
  className?: string;
};

export function AttachmentIcon({ kind, className }: AttachmentIconProps) {
  const Icon = FILE_KIND_ICONS[kind];
  return <Icon aria-hidden="true" className={className} />;
}
