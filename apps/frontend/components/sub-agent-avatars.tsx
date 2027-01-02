import { AgentAvatar } from "@/components/agent-avatar";
import { cn } from "@/lib/utils";

type SubAgentAvatar = {
  id: string;
  name: string;
  avatarUrl?: string;
  avatarColor?: number;
};

export function SubAgentAvatars({
  subAgents,
  className,
}: {
  subAgents: readonly SubAgentAvatar[];
  className?: string;
}) {
  if (subAgents.length === 0) return null;
  const shown = subAgents.slice(0, 3);
  const overflow = subAgents.length - shown.length;
  return (
    <span className="flex min-w-0 items-center">
      <span aria-hidden="true" className="flex items-center -space-x-1">
        {shown.map((subAgent) => (
          <AgentAvatar
            key={subAgent.id}
            agent={subAgent}
            className={cn("size-4 border", className)}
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
        Can delegate to {subAgents.map((subAgent) => subAgent.name).join(", ")}
      </span>
    </span>
  );
}
