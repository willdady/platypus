"use client";

import { ArrowUpRightIcon, DownloadIcon, XIcon } from "lucide-react";
import { type ArtifactList } from "@platypus/schemas";
import type { PlatypusUIMessage, SandboxUpload } from "@platypus/schemas";
import { Button } from "@/components/ui/button";
import { IconAction } from "@/components/icon-action";
import { ListError, ListState } from "@/components/list-state";
import { LoadingRegion, SkeletonLine } from "@/components/list-skeletons";
import { type Scope, type Serialized } from "@/lib/api-write";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { messageAttachments } from "@/lib/message-parts";
import { isSteeringMessagePart } from "@/lib/steering-messages";
import {
  isEmbeddedFile,
  isEmbeddedText,
  openEmbeddedText,
} from "@/lib/embedded-file";
import { fetcher } from "@/lib/utils";
import type { ArtifactOpenTarget } from "./artifact-tool-card";
import {
  ArtifactRow,
  OfferedFileRow,
  offeredFiles,
  iconFor,
  TrayRow,
} from "./offered-files";
import type { OfferedFile } from "./offered-files";

export type AgentSessionFilesData = {
  attachments: Array<{ name: string; url: string; mediaType?: string }>;
  uploads: SandboxUpload[];
  offered: OfferedFile[];
};

// why: the model may write `./a.csv` for the upload `a.csv`; both name one sandbox file
function fileKey(path: string): string {
  return path.replace(/^(?:\.\/)+/, "");
}

export function agentSessionFilesData(
  messages: PlatypusUIMessage[],
): AgentSessionFilesData {
  const attachments: AgentSessionFilesData["attachments"] = [];
  const uploads: AgentSessionFilesData["uploads"] = [];
  const parts: NonNullable<PlatypusUIMessage["parts"]> = [];
  const latestUploadSize = new Map<string, number>();
  const offeredBackUnchanged = new Map<string, boolean>();
  for (const message of messages) {
    if (message.role === "user") {
      for (const part of messageAttachments(message.parts)) {
        attachments.push({
          name: part.filename ?? "Attachment",
          url: part.url,
          mediaType: part.mediaType,
        });
      }
    }
    for (const part of message.parts ?? []) {
      parts.push(part);
      if (isSteeringMessagePart(part)) {
        const steeringParts = part.parts as unknown as NonNullable<
          PlatypusUIMessage["parts"]
        >;
        for (const steeringPart of steeringParts) {
          if (steeringPart.type === "file") {
            attachments.push({
              name: steeringPart.filename ?? "Attachment",
              url: steeringPart.url,
              mediaType: steeringPart.mediaType,
            });
          } else if (steeringPart.type === "data-sandbox-upload") {
            const upload = steeringPart.data;
            uploads.push(upload);
            latestUploadSize.set(fileKey(upload.path), upload.size);
          }
        }
      } else if (
        message.role === "user" &&
        part.type === "data-sandbox-upload"
      ) {
        const upload = part.data;
        uploads.push(upload);
        latestUploadSize.set(fileKey(upload.path), upload.size);
      } else if (
        part.type === "tool-fsDownload" &&
        part.state === "output-available"
      ) {
        // why: an upload offered back unchanged is the user's file, not one made here; only the latest upload before the offer says what the path held
        offeredBackUnchanged.set(
          part.output.path,
          latestUploadSize.get(fileKey(part.output.path)) === part.output.size,
        );
      }
    }
  }
  return {
    attachments,
    uploads,
    // why: offeredFiles keeps each path's latest offer, the same one recorded last above
    offered: offeredFiles(parts).filter(
      ({ path }) => !offeredBackUnchanged.get(path),
    ),
  };
}

const AGENT_SESSION_ARTIFACT_PAGE_SIZE = 100;

export function agentSessionArtifactCountEntity(
  agentSessionId: string,
): string {
  return `artifacts?${new URLSearchParams({ sourceAgentSessionId: agentSessionId, limit: "1" })}`;
}

export function agentSessionArtifactsEntity(agentSessionId: string): string {
  return `artifacts?${new URLSearchParams({
    sourceAgentSessionId: agentSessionId,
    limit: String(AGENT_SESSION_ARTIFACT_PAGE_SIZE),
    offset: "0",
  })}`;
}

export function isAgentSessionArtifactsKey(
  key: unknown,
  agentSessionId: string,
): boolean {
  if (typeof key !== "string") return false;
  try {
    const url = new URL(key, "http://local");
    return (
      url.pathname.endsWith("/artifacts") &&
      url.searchParams.get("sourceAgentSessionId") === agentSessionId
    );
  } catch {
    return false;
  }
}

export async function readAgentSessionArtifacts(
  key: string,
): Promise<Serialized<ArtifactList>> {
  const first = await fetcher<Serialized<ArtifactList>>(key);
  const byId = new Map(
    first.results.map((artifact) => [artifact.id, artifact]),
  );
  let offset = first.results.length;
  while (byId.size < first.totalCount) {
    const url = new URL(key);
    url.searchParams.set("offset", String(offset));
    const page = await fetcher<Serialized<ArtifactList>>(url);
    if (page.results.length === 0) break;
    offset += page.results.length;
    for (const artifact of page.results) byId.set(artifact.id, artifact);
  }
  return { ...first, results: [...byId.values()] };
}

export function AgentSessionFilesPanel({
  scope,
  agentSessionId,
  data,
  onOpenArtifact,
  onClose,
}: {
  scope: Scope;
  agentSessionId: string;
  data: AgentSessionFilesData;
  onOpenArtifact: (target: ArtifactOpenTarget) => void;
  onClose: () => void;
}) {
  const {
    data: artifacts,
    error: artifactsError,
    isLoading: artifactsLoading,
    mutate: retryArtifacts,
  } = useScopedSWR<ArtifactList>(
    agentSessionArtifactsEntity(agentSessionId),
    scope,
    {
      fetcher: readAgentSessionArtifacts,
    },
  );
  const rows = artifacts?.results ?? [];
  const loading = artifactsLoading || (!artifacts && !artifactsError);
  const empty =
    !loading &&
    !artifactsError &&
    rows.length === 0 &&
    data.attachments.length === 0 &&
    data.uploads.length === 0 &&
    data.offered.length === 0;

  return (
    <section
      aria-label="Session files"
      className="flex size-full flex-col overflow-hidden"
    >
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h2 className="font-medium text-sm">Files in this session</h2>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Close files panel"
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </div>
      <div className="flex-1 overflow-y-auto p-4">
        {empty ? (
          <ListState variant="empty">No files yet.</ListState>
        ) : (
          <div className="flex flex-col gap-6">
            {(data.attachments.length > 0 || data.uploads.length > 0) && (
              <div>
                <h3 className="mb-2 text-muted-foreground text-xs font-medium uppercase">
                  Uploaded
                </h3>
                <ul aria-label="Uploaded" className="flex flex-col gap-2">
                  {data.attachments.map((file, index) => (
                    <TrayRow
                      key={`${file.url}-${index}`}
                      icon={iconFor(file.name)}
                      name={file.name}
                      fullName={file.name}
                      detail={
                        <span className="min-w-0 truncate">
                          {file.mediaType}
                        </span>
                      }
                    >
                      {!isEmbeddedFile(file.url) && (
                        <Button size="sm" asChild>
                          <a href={file.url} target="_blank" rel="noreferrer">
                            <ArrowUpRightIcon /> Open
                          </a>
                        </Button>
                      )}
                      {isEmbeddedText(file.url) && (
                        <Button
                          size="sm"
                          onClick={() => openEmbeddedText(file.url)}
                        >
                          <ArrowUpRightIcon /> Open
                        </Button>
                      )}
                      <IconAction
                        label="Download"
                        variant="outline"
                        plainAnchor
                        href={file.url}
                        download={file.name}
                      >
                        <DownloadIcon />
                      </IconAction>
                    </TrayRow>
                  ))}
                  {data.uploads.map((upload, index) => (
                    // why: an upload offered back unchanged is listed only here, so its download lives here too
                    <OfferedFileRow
                      key={`${upload.path}-${index}`}
                      path={upload.path}
                      size={upload.size}
                    />
                  ))}
                </ul>
              </div>
            )}
            {(loading ||
              artifactsError ||
              rows.length > 0 ||
              data.offered.length > 0) && (
              <div>
                <h3 className="mb-2 text-muted-foreground text-xs font-medium uppercase">
                  Made in this session
                </h3>
                {loading && (
                  <LoadingRegion
                    label="Loading Artifacts"
                    className="flex flex-col gap-2 py-2"
                  >
                    <SkeletonLine className="w-full" />
                    <SkeletonLine className="w-2/3" />
                  </LoadingRegion>
                )}
                {Boolean(artifactsError) && (
                  <ListError
                    error={artifactsError}
                    subject="Artifacts"
                    onRetry={() => void retryArtifacts()}
                  />
                )}
                {(rows.length > 0 || data.offered.length > 0) && (
                  <ul
                    aria-label="Made in this session"
                    className="flex flex-col gap-2"
                  >
                    {rows.map((artifact) => (
                      <ArtifactRow
                        key={artifact.id}
                        artifact={artifact}
                        scope={scope}
                        onOpen={onOpenArtifact}
                      />
                    ))}
                    {data.offered.map((file) => (
                      <OfferedFileRow key={file.path} {...file} />
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
