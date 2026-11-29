"use client";

import { DownloadIcon, XIcon } from "lucide-react";
import { formatFileSize, type ArtifactList } from "@platypus/schemas";
import type { PlatypusUIMessage } from "@platypus/schemas";
import { Button } from "@/components/ui/button";
import { ListError, ListState } from "@/components/list-state";
import { LoadingRegion, SkeletonLine } from "@/components/list-skeletons";
import { type Scope, type Serialized } from "@/lib/api-write";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { messageAttachments, messageSandboxUploads } from "@/lib/message-parts";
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

export type ChatFilesData = {
  attachments: Array<{ name: string; url: string; mediaType?: string }>;
  uploads: Array<{ path: string; size: number }>;
  offered: OfferedFile[];
};

export function chatFilesData(messages: PlatypusUIMessage[]): ChatFilesData {
  const attachments: ChatFilesData["attachments"] = [];
  const uploads = new Map<string, { path: string; size: number }>();
  const parts: NonNullable<PlatypusUIMessage["parts"]> = [];
  for (const message of messages) {
    if (message.role === "user") {
      for (const part of messageAttachments(message.parts)) {
        attachments.push({
          name: part.filename ?? "Attachment",
          url: part.url,
          mediaType: part.mediaType,
        });
      }
      for (const upload of messageSandboxUploads(message.parts)) {
        uploads.set(upload.path, upload);
      }
    }
    parts.push(...(message.parts ?? []));
  }
  return {
    attachments,
    uploads: [...uploads.values()],
    offered: offeredFiles(parts),
  };
}

const CHAT_ARTIFACT_PAGE_SIZE = 100;

export function chatArtifactsEntity(chatId: string, offset?: number): string {
  const query = new URLSearchParams({ sourceChatId: chatId });
  if (offset !== undefined) {
    query.set("limit", String(CHAT_ARTIFACT_PAGE_SIZE));
    query.set("offset", String(offset));
  }
  return `artifacts?${query}`;
}

export function isChatArtifactsKey(key: unknown, chatId: string): boolean {
  if (typeof key !== "string") return false;
  try {
    const url = new URL(key, "http://local");
    return (
      url.pathname.endsWith("/artifacts") &&
      url.searchParams.get("sourceChatId") === chatId
    );
  } catch {
    return false;
  }
}

export async function readChatArtifacts(
  key: string,
): Promise<Serialized<ArtifactList>> {
  const first = await fetcher<Serialized<ArtifactList>>(key);
  const results = [...first.results];
  while (results.length < first.totalCount) {
    const url = new URL(key);
    url.searchParams.set("offset", String(results.length));
    const page = await fetcher<Serialized<ArtifactList>>(url);
    if (page.results.length === 0) {
      throw new Error("The Artifact list changed while it was being read");
    }
    results.push(...page.results);
  }
  return { ...first, results };
}

export function ChatFilesPanel({
  scope,
  chatId,
  data,
  onOpenArtifact,
  onClose,
}: {
  scope: Scope;
  chatId: string;
  data: ChatFilesData;
  onOpenArtifact: (target: ArtifactOpenTarget) => void;
  onClose: () => void;
}) {
  const {
    data: artifacts,
    error: artifactsError,
    isLoading: artifactsLoading,
    mutate: retryArtifacts,
  } = useScopedSWR<ArtifactList>(chatArtifactsEntity(chatId, 0), scope, {
    fetcher: readChatArtifacts,
  });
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
      aria-label="Chat files"
      className="flex size-full flex-col overflow-hidden"
    >
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h2 className="font-medium text-sm">Files in this chat</h2>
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
          <ListState variant="empty">
            Files you attach and files or Artifacts the Agent creates in this
            chat show up here.
          </ListState>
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
                      <Button size="sm" variant="outline" asChild>
                        <a href={file.url} download={file.name}>
                          <DownloadIcon /> Download
                        </a>
                      </Button>
                    </TrayRow>
                  ))}
                  {data.uploads.map((upload) => (
                    <TrayRow
                      key={upload.path}
                      icon={iconFor(upload.path)}
                      name={upload.path.split("/").pop() || upload.path}
                      fullName={upload.path}
                      detail={
                        <>
                          <span className="min-w-0 truncate font-mono">
                            {upload.path}
                          </span>
                          <span className="shrink-0">
                            {formatFileSize(upload.size)}
                          </span>
                        </>
                      }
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
                  Made in this chat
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
                    aria-label="Made in this chat"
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
