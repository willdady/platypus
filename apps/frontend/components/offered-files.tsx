"use client";

import type { ReactNode } from "react";
import {
  ArrowUpRightIcon,
  DownloadIcon,
  GlobeIcon,
  WorkflowIcon,
  type LucideIcon,
} from "lucide-react";
import { useParams } from "next/navigation";
import {
  formatFileSize,
  type ArtifactListItem,
  type ArtifactType,
  type PlatypusUIMessage,
} from "@platypus/schemas";
import { useBackendUrl } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { IconAction } from "@/components/icon-action";
import { scopedUrl, type Scope, type Serialized } from "@/lib/api-write";
import { artifactTypeLabel } from "@/lib/artifact-file";
import { downloadArtifact } from "@/lib/artifact-download";
import { fileKind, fileKindIcon } from "@/lib/file-kind";
import { readArtifact, useStoredArtifact } from "@/hooks/use-artifact";
import { useMutation } from "@/hooks/use-mutation";
import {
  ARTIFACT_DELETED_DETAIL,
  type ArtifactOpenTarget,
  type StoredArtifact,
} from "./artifact-tool-card";

type MessagePart = NonNullable<PlatypusUIMessage["parts"]>[number];

export type OfferedFile = { path: string; size?: number };

export function offeredFiles(parts: readonly MessagePart[]): OfferedFile[] {
  const byPath = new Map<string, OfferedFile>();
  // why: the tray reads in offer order, so a re-offered path sits at its latest offer
  for (const part of parts) {
    if (part.type === "tool-fsDownload" && part.state === "output-available") {
      byPath.delete(part.output.path);
      byPath.set(part.output.path, part.output);
    }
  }
  return [...byPath.values()];
}

const ARTIFACT_ICONS: Record<ArtifactType, LucideIcon> = {
  markdown: fileKindIcon("document"),
  code: fileKindIcon("code"),
  mermaid: WorkflowIcon,
  html: GlobeIcon,
  svg: fileKindIcon("image"),
};

export function iconFor(path: string): LucideIcon {
  return fileKindIcon(fileKind(path));
}

export function basename(path: string): string {
  return path.split("/").pop() || path;
}

export function TrayRow({
  icon: Icon,
  name,
  detail,
  fullName,
  children,
}: {
  icon: LucideIcon;
  name: string;
  detail: ReactNode;
  fullName: string;
  children?: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 rounded-lg border bg-card p-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted">
        <Icon className="size-5 text-muted-foreground" />
      </span>
      <div className="min-w-0 flex-1" title={fullName}>
        <div className="truncate font-medium text-sm">{name}</div>
        <div className="flex gap-2 text-muted-foreground text-xs">{detail}</div>
      </div>
      <div className="flex shrink-0 gap-2">{children}</div>
    </li>
  );
}

function isListedArtifact(
  artifact: StoredArtifact | Serialized<ArtifactListItem>,
): artifact is Serialized<ArtifactListItem> {
  return "latestVersion" in artifact;
}

export function ArtifactRow({
  artifact,
  scope,
  onOpen,
}: {
  artifact: StoredArtifact | Serialized<ArtifactListItem>;
  scope?: Scope | null;
  onOpen?: (target: ArtifactOpenTarget) => void;
}) {
  const backendUrl = useBackendUrl();
  // why: a list row carries the latest version but no stored reference, so its content is read only for Download
  const listed = isListedArtifact(artifact);
  const stored = listed ? undefined : artifact;
  const { data, deleted } = useStoredArtifact(stored, scope);
  const type = listed ? artifact.type : data?.artifact?.type;
  const title = data?.artifact?.title ?? artifact.title;
  const version = listed ? artifact.latestVersion : artifact.version;

  const download = useMutation(async () => {
    const read =
      data ??
      (backendUrl && scope
        ? readArtifact(backendUrl, scope, artifact.id, version)
        : undefined);
    if (read) await downloadArtifact(read);
  });

  return (
    <TrayRow
      icon={type ? ARTIFACT_ICONS[type] : fileKindIcon("other")}
      name={title}
      detail={
        <span className="min-w-0 truncate">
          {deleted
            ? ARTIFACT_DELETED_DETAIL
            : [
                type ? artifactTypeLabel(type) : undefined,
                version !== undefined ? `Version ${version}` : undefined,
              ]
                .filter(Boolean)
                .join(" · ")}
        </span>
      }
      fullName={title}
    >
      {!deleted && onOpen && (
        <Button size="sm" onClick={() => onOpen({ id: artifact.id, version })}>
          <ArrowUpRightIcon /> Open
        </Button>
      )}
      {!deleted && (data || (!stored && backendUrl && scope)) && (
        <IconAction
          label="Download"
          variant="outline"
          disabled={download.pending}
          onClick={() => void download.run()}
        >
          <DownloadIcon />
        </IconAction>
      )}
    </TrayRow>
  );
}

export function OfferedFileRow({ path, size }: OfferedFile) {
  const backendUrl = useBackendUrl();
  const params = useParams<{ orgId: string; workspaceId: string }>();
  const name = basename(path);

  return (
    <TrayRow
      icon={iconFor(name)}
      name={name}
      fullName={path}
      detail={
        <>
          <span className="min-w-0 truncate font-mono">{path}</span>
          {size !== undefined && (
            <span className="shrink-0">{formatFileSize(size)}</span>
          )}
        </>
      }
    >
      {backendUrl && (
        <IconAction
          label="Download"
          variant="default"
          plainAnchor
          href={`${scopedUrl(backendUrl, "sandbox/file", params)}?${new URLSearchParams({ path })}`}
        >
          <DownloadIcon />
        </IconAction>
      )}
    </TrayRow>
  );
}

export function OfferedFiles({
  files,
  artifacts,
  scope,
  onOpen,
}: {
  files: OfferedFile[];
  artifacts: StoredArtifact[];
  scope?: Scope | null;
  onOpen?: (target: ArtifactOpenTarget) => void;
}) {
  return (
    <ul aria-label="Files and artifacts" className="flex flex-col gap-2 pl-8">
      {files.map((file) => (
        <OfferedFileRow key={file.path} {...file} />
      ))}
      {artifacts.map((artifact) => (
        <ArtifactRow
          key={artifact.id}
          artifact={artifact}
          scope={scope}
          onOpen={onOpen}
        />
      ))}
    </ul>
  );
}
