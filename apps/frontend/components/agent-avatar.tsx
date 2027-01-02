import { Bot } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";

export type AgentAvatarAgent = {
  name: string;
  avatarUrl?: string;
  avatarColor?: number;
};

export function AgentAvatar({
  agent,
  className,
  alt,
  decorative = false,
  replying = false,
}: {
  agent: AgentAvatarAgent;
  className?: string;
  alt?: string;
  decorative?: boolean;
  replying?: boolean;
}) {
  const avatarColor =
    agent.avatarColor !== undefined && !agent.avatarUrl
      ? agent.avatarColor
      : undefined;
  const hue =
    avatarColor === undefined ? undefined : (15 + avatarColor * 150) % 360;
  const avatar = (
    <Avatar className={replying ? "relative size-full" : className}>
      {agent.avatarUrl && (
        <AvatarImage
          className="object-cover"
          src={agent.avatarUrl}
          alt={decorative ? "" : (alt ?? agent.name)}
        />
      )}
      <AvatarFallback
        className="@container"
        role={decorative ? undefined : "img"}
        aria-label={
          decorative ? undefined : `${agent.name || "Assistant"} avatar`
        }
        aria-hidden={decorative || undefined}
        style={
          hue === undefined
            ? undefined
            : {
                backgroundColor: `oklch(var(--avatar-bg) ${hue})`,
                color: `oklch(var(--avatar-fg) ${hue})`,
              }
        }
      >
        <Bot
          // why: padding sits inside the drawing so it stays on whole pixels; one unit right and up offsets the antenna, which bends left and adds height
          viewBox="-9 -7 40 40"
          className={cn(
            // why: from 40px the sideways shift is a whole pixel or more, which shows
            "size-full @min-[2.5rem]:-translate-x-px",
            hue === undefined && "text-muted-foreground",
          )}
        />
      </AvatarFallback>
    </Avatar>
  );
  if (!replying) return avatar;
  return (
    <span className={cn("relative", className)}>
      <span
        role="img"
        aria-label="Replying"
        className="absolute inset-0 animate-avatar-pulse rounded-full text-foreground/90 [box-shadow:0_0_0_1.5px_currentColor]"
      />
      {avatar}
    </span>
  );
}
