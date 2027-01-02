"use client";

import { useMemo } from "react";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import {
  MessageResponse,
  type MessageResponseProps,
} from "./ai-elements/message";
import { MarkdownImage, type MarkdownImageProps } from "./markdown-image";

// why: picture/source srcSet loads without the image rule, so those tags are dropped whole
const REQUEST_TRIGGERING_ELEMENTS = new Set([
  "audio",
  "base",
  "embed",
  "form",
  "iframe",
  "link",
  "meta",
  "object",
  "picture",
  "script",
  "source",
  "track",
  "video",
]);

export const artifactSchema = {
  ...defaultSchema,
  tagNames: (defaultSchema.tagNames ?? []).filter(
    (tag) => !REQUEST_TRIGGERING_ELEMENTS.has(tag),
  ),
  protocols: {
    ...defaultSchema.protocols,
    src: [...(defaultSchema.protocols?.src ?? []), "data"],
  },
};
const artifactRehypePlugins: NonNullable<
  MessageResponseProps["rehypePlugins"]
> = [rehypeRaw, [rehypeSanitize, artifactSchema]];

export type ArtifactGutter = "document" | "source";

// why: a document outgrows its pane-high box, hiding the pane's inset; source scrolls inside its block
const GUTTER: Record<ArtifactGutter, string> = {
  document: "pb-4",
  source: "size-full [&_[data-streamdown=code-block-body]]:pb-8",
};

export function ArtifactMarkdown({
  content,
  storageBaseUrl,
  className,
  gutter,
}: {
  content: string;
  storageBaseUrl?: string | null;
  className?: string;
  gutter?: ArtifactGutter;
}) {
  const components = useMemo(
    () => ({
      img: (props: MarkdownImageProps) => (
        <MarkdownImage {...props} storageBaseUrl={storageBaseUrl} />
      ),
    }),
    [storageBaseUrl],
  );

  const document = (
    <MessageResponse
      className={className}
      components={components}
      rehypePlugins={artifactRehypePlugins}
      urlTransform={(url) => url}
    >
      {content}
    </MessageResponse>
  );

  return gutter ? (
    <div data-testid="artifact-gutter" className={GUTTER[gutter]}>
      {document}
    </div>
  ) : (
    document
  );
}

export function fencedCode(content: string, language: string): string {
  const longestRun = Math.max(
    2,
    ...(content.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(longestRun + 1);
  return `${fence}${language}\n${content}\n${fence}`;
}
