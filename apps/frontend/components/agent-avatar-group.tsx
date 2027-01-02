import { AgentAvatar, type AgentAvatarAgent } from "@/components/agent-avatar";
import { NameListTooltip } from "@/components/count-tooltip";
import { cn } from "@/lib/utils";

const MAX_SHOWN = 5;

export function AgentAvatarGroup({
  agents,
  label,
  className,
}: {
  agents: readonly (AgentAvatarAgent & { id: string })[];
  label: string;
  className?: string;
}) {
  if (agents.length === 0) return null;
  const shown = agents.slice(0, MAX_SHOWN);
  const overflow = agents.length - shown.length;
  const names = agents.map((agent) => agent.name);
  return (
    <NameListTooltip names={names}>
      <span className="flex w-fit shrink-0 items-center">
        <span aria-hidden="true" className="flex items-center -space-x-1">
          {shown.map((agent) => (
            <AgentAvatar
              key={agent.id}
              agent={agent}
              className={cn("size-5 border", className)}
              decorative
            />
          ))}
          {overflow > 0 && (
            <span className="ml-1.5 text-xs text-muted-foreground">
              +{overflow}
            </span>
          )}
        </span>
        <span className="sr-only">
          {label} {names.join(", ")}
        </span>
      </span>
    </NameListTooltip>
  );
}
