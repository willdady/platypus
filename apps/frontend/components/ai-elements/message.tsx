"use client";

import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { linkSafety } from "@/components/link-safety";
import { imageSafety } from "@/components/markdown-image";
import { FILE_KIND_ICONS, fileKindLabel } from "@/lib/file-kind";
import { attachmentKind } from "@/lib/message-parts";
import { useStreamdownControls } from "@/hooks/use-streamdown-controls";
import { cn } from "@/lib/utils";
import type { FileUIPart, UIMessage } from "ai";
import { useTheme } from "next-themes";
import type { ComponentProps, HTMLAttributes, ReactNode } from "react";
import { memo } from "react";
import { Streamdown } from "streamdown";
import { darkPlugins, lightPlugins } from "./lazy-streamdown-plugins";

export type MessageProps = HTMLAttributes<HTMLDivElement> & {
  from: UIMessage["role"];
  avatar?: ReactNode;
};

export function Message({
  className,
  from,
  avatar,
  children,
  ...props
}: MessageProps) {
  return (
    <div
      className={cn(
        "group flex w-full gap-2 sm:max-w-[80%]",
        // why: on a phone only the User's bubble keeps a gutter, to show whose it is
        from === "user"
          ? "is-user ml-auto max-w-[95%] justify-end"
          : "is-assistant",
        className,
      )}
      {...props}
    >
      {from === "assistant" && avatar && (
        <div className="mt-0.5 flex-shrink-0">{avatar}</div>
      )}
      <div className="flex min-w-0 flex-col gap-2">{children}</div>
    </div>
  );
}

export type MessageContentProps = HTMLAttributes<HTMLDivElement>;

export function MessageContent({
  children,
  className,
  ...props
}: MessageContentProps) {
  return (
    <div
      className={cn(
        "is-user:dark flex w-fit flex-col gap-2 overflow-hidden text-sm",
        "group-[.is-user]:ml-auto group-[.is-user]:rounded-lg group-[.is-user]:bg-secondary group-[.is-user]:px-4 group-[.is-user]:py-3 group-[.is-user]:text-foreground",
        "group-[.is-assistant]:text-foreground",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export type MessageActionsProps = ComponentProps<"div">;

export function MessageActions({
  className,
  children,
  ...props
}: MessageActionsProps) {
  return (
    <div className={cn("flex items-center gap-1", className)} {...props}>
      {children}
    </div>
  );
}

export type MessageActionProps = ComponentProps<typeof Button> & {
  tooltip?: string | false;
  label?: string;
};

export function MessageAction({
  tooltip,
  children,
  label,
  variant = "ghost",
  size = "icon-sm",
  ...props
}: MessageActionProps) {
  const tooltipText = tooltip === false ? undefined : (tooltip ?? label);
  const button = (
    <Button size={size} type="button" variant={variant} {...props}>
      {children}
      <span className="sr-only">{label || tooltip}</span>
    </Button>
  );

  if (tooltipText) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent>
          <p>{tooltipText}</p>
        </TooltipContent>
      </Tooltip>
    );
  }

  return button;
}

export type MessageResponseProps = ComponentProps<typeof Streamdown>;

export const MessageResponse = memo(
  ({ className, ...props }: MessageResponseProps) => {
    const controls = useStreamdownControls();
    const { resolvedTheme } = useTheme();
    return (
      <Streamdown
        linkSafety={linkSafety}
        components={imageSafety}
        controls={controls}
        plugins={resolvedTheme === "dark" ? darkPlugins : lightPlugins}
        {...props}
        className={cn(
          "size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
          className,
        )}
      />
    );
  },
  (prevProps, nextProps) => prevProps.children === nextProps.children,
);

MessageResponse.displayName = "MessageResponse";

export type MessageAttachmentProps = HTMLAttributes<HTMLDivElement> & {
  data: FileUIPart;
  className?: string;
};

export function MessageAttachment({
  data,
  className,
  ...props
}: MessageAttachmentProps) {
  const filename = data.filename || "Attachment";
  const kind = attachmentKind(data);
  const Icon = FILE_KIND_ICONS[kind];

  return (
    <div
      className={cn(
        "flex max-w-full min-w-0 items-center gap-2 rounded-lg border px-3 py-2 text-sm",
        className,
      )}
      {...props}
    >
      <Icon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      <span className="min-w-0 truncate font-medium">{filename}</span>
      {data.mediaType && (
        <span className="shrink-0 text-muted-foreground text-xs">
          {fileKindLabel(kind, data.filename, data.mediaType)}
        </span>
      )}
    </div>
  );
}

export type MessageAttachmentsProps = ComponentProps<"div">;

export function MessageAttachments({
  children,
  className,
  ...props
}: MessageAttachmentsProps) {
  if (!children) {
    return null;
  }

  return (
    <div
      className={cn(
        "ml-auto flex w-fit flex-wrap items-start gap-2",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
