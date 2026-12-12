"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { FileText, FileWarning, TriangleAlert } from "lucide-react";
import { resolveExtractedTextCap } from "@platypus/schemas";
import { usePromptInputAttachments } from "./ai-elements/prompt-input";
import { classifyAttachment } from "@/lib/model-config";
import { inlinedTextCount, type InlinedTextCount } from "@/lib/inlined-text";

function FilenameList({
  files,
}: {
  files: { id: string; filename?: string }[];
}) {
  return files.map((file, index) => (
    <Fragment key={file.id}>
      {index > 0 && ", "}
      <span className="font-medium text-foreground">
        {file.filename || "attachment"}
      </span>
    </Fragment>
  ));
}

// why: text only — the hint names the menu item, it never moves or uploads a file
function SandboxHint({ children }: { children: ReactNode }) {
  return (
    <>
      {" "}
      <span className="font-medium text-foreground">Upload to Sandbox</span> in
      the + menu {children}
    </>
  );
}

function useInlinedTextCounts(urls: string[], cap: number) {
  const [counts, setCounts] = useState<Record<string, InlinedTextCount>>({});
  const key = urls.map((url) => `${url}\u0001${cap}`).join("\u0000");

  useEffect(() => {
    let active = true;
    const unique = new Set(key ? key.split("\u0000") : []);
    for (const entry of unique) {
      const [url] = entry.split("\u0001");
      if (!url) continue;
      void inlinedTextCount(url, cap).then((count) => {
        if (!active || !count) return;
        setCounts((prev) => ({ ...prev, [url]: count }));
      });
    }
    return () => {
      active = false;
    };
  }, [key, cap]);

  return counts;
}

function formatCount(value: number) {
  return value.toLocaleString("en-US");
}

export function FileCompatibilityWarning({
  passthroughFileTypes,
  canUploadToSandbox = false,
  maxExtractedTextChars,
}: {
  passthroughFileTypes: string[];
  canUploadToSandbox?: boolean;
  maxExtractedTextChars?: number;
}) {
  const attachments = usePromptInputAttachments();
  const cap = resolveExtractedTextCap(maxExtractedTextChars);

  const classify = (file: { mediaType?: string; filename?: string }) =>
    classifyAttachment(
      { mediaType: file.mediaType, filename: file.filename },
      passthroughFileTypes,
    );

  const blocked = attachments.files.filter((f) => classify(f) === "reject");
  const extracted = attachments.files.filter((f) => classify(f) === "extract");
  // why: a PDF or DOCX has no length until extraction runs, so only inlined text is counted
  const inlined = attachments.files.filter((f) => classify(f) === "text");
  const counts = useInlinedTextCounts(
    inlined.map((file) => file.url),
    cap,
  );
  const overCap = inlined.flatMap((file) => {
    const count = counts[file.url];
    if (!count || count.cap !== cap || count.total <= cap) return [];
    return [{ file, count }];
  });

  if (blocked.length === 0 && extracted.length === 0 && overCap.length === 0) {
    return null;
  }

  return (
    <div className="mb-2 flex flex-col gap-2 self-stretch px-3 first:mt-3">
      {blocked.length > 0 && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-warning-foreground"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          <span>
            The selected model can&apos;t read <FilenameList files={blocked} />.
            Remove {blocked.length === 1 ? "it" : "them"} or switch to a model
            that accepts {blocked.length === 1 ? "it" : "them"}. This is a
            capability limit, not a security filter.
            {canUploadToSandbox && (
              <SandboxHint>lets the Agent read it there.</SandboxHint>
            )}
          </span>
        </div>
      )}
      {extracted.length > 0 && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border bg-muted/50 p-3 text-sm text-muted-foreground"
        >
          <FileText className="mt-0.5 size-4 shrink-0" />
          <span>
            The selected model can&apos;t read{" "}
            <FilenameList files={extracted} /> natively, so{" "}
            {extracted.length === 1 ? "it" : "they"} will be sent as extracted
            text — tables, layout and images are lost.
            {canUploadToSandbox && (
              <SandboxHint>
                if you need tables, layout, or the whole file.
              </SandboxHint>
            )}
          </span>
        </div>
      )}
      {overCap.map(({ file, count }) => (
        <div
          key={file.id}
          role="status"
          className="flex items-start gap-2 rounded-md border bg-muted/50 p-3 text-sm text-muted-foreground"
        >
          <FileWarning className="mt-0.5 size-4 shrink-0" />
          <span>
            <span className="font-medium text-foreground">
              {file.filename || "attachment"}
            </span>{" "}
            is {formatCount(count.total)} characters; the first{" "}
            {formatCount(count.included)} will be sent.
            {canUploadToSandbox && (
              <SandboxHint>sends the whole file instead.</SandboxHint>
            )}
          </span>
        </div>
      ))}
    </div>
  );
}
