import type { Agent } from "@platypus/schemas";
import { Bot } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";

export function AgentAvatar({
  agent,
  className,
  alt,
  decorative = false,
  replying = false,
}: {
  agent: Pick<Agent, "name" | "avatarUrl">;
  className?: string;
  alt?: string;
  decorative?: boolean;
  replying?: boolean;
}) {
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
        role={decorative ? undefined : "img"}
        aria-label={
          decorative ? undefined : `${agent.name || "Assistant"} avatar`
        }
        aria-hidden={decorative || undefined}
      >
        <Bot className="size-3/5 text-muted-foreground" />
      </AvatarFallback>
    </Avatar>
  );
  if (!replying) return avatar;
  return (
    <span className={cn("relative", className)}>
      <span
        role="img"
        aria-label="Replying"
        className="absolute inset-0 animate-avatar-pulse rounded-full text-foreground/70 [box-shadow:0_0_0_1.5px_currentColor]"
      />
      {avatar}
    </span>
  );
}
