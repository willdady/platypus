"use client";

import { isPresentableUrl } from "@platypus/schemas";
import {
  useState,
  type ClassAttributes,
  type ImgHTMLAttributes,
  type MouseEvent,
} from "react";
import type { ExtraProps } from "streamdown";
import { useBackendUrl } from "@/components/auth-provider";
import { linkSafety } from "@/components/link-safety";
import { resolveArtifactImageSource } from "@/lib/artifact-file";

export type MarkdownImageProps = ClassAttributes<HTMLImageElement> &
  ImgHTMLAttributes<HTMLImageElement> &
  ExtraProps;

// why: what Streamdown writes as the src of an image still streaming in
const INCOMPLETE_IMAGE = "streamdown:incomplete-image";

function BlockedImageLink({ url }: { url: string }) {
  const [asking, setAsking] = useState(false);
  const handleClick = (event: MouseEvent) => {
    event.preventDefault();
    // why: an image inside a link would open that link's dialog too
    event.stopPropagation();
    setAsking(true);
  };
  return (
    <>
      <a
        href={url}
        target="_blank"
        rel="noreferrer noopener"
        className="truncate underline"
        onClick={handleClick}
      >
        {url}
      </a>
      {asking &&
        linkSafety.renderModal?.({
          isOpen: true,
          onClose: () => setAsking(false),
          onConfirm: () => window.open(url, "_blank", "noreferrer,noopener"),
          url,
        })}
    </>
  );
}

export function MarkdownImage({
  storageBaseUrl,
  ...props
}: MarkdownImageProps & { storageBaseUrl?: string | null }) {
  const backendUrl = useBackendUrl();
  const url = typeof props.src === "string" ? props.src : undefined;
  const alt = typeof props.alt === "string" ? props.alt : undefined;
  if (url === INCOMPLETE_IMAGE) return null;
  const resolved = url
    ? resolveArtifactImageSource(url, backendUrl, storageBaseUrl)
    : undefined;

  if (resolved !== undefined) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={resolved}
        alt={alt ?? ""}
        className="max-w-full rounded-lg border"
        loading="lazy"
        decoding="async"
      />
    );
  }

  return (
    <span
      data-blocked-image=""
      className="my-2 inline-flex max-w-full flex-col gap-1 rounded-lg border-2 border-dashed px-3 py-2 text-muted-foreground text-xs"
    >
      <span>Image blocked{alt ? `: ${alt}` : ""}</span>
      {url &&
        (isPresentableUrl(url) ? (
          <BlockedImageLink url={url} />
        ) : (
          <span className="truncate">{url}</span>
        ))}
    </span>
  );
}

// why: every Markdown renderer showing agent-writable content must use these; a remote image sends its URL out unasked
export const imageSafety = {
  img: MarkdownImage,
  // why: a <picture> source loads without reaching the img rule
  source: () => null,
};
