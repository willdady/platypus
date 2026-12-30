import { Network } from "lucide-react";
import { cn } from "@/lib/utils";

export function A2aClientIcon({
  client,
  className,
}: {
  client: string;
  className?: string;
}) {
  return (
    <Network
      className={cn("size-3 shrink-0 text-muted-foreground", className)}
      role="img"
      aria-label={`Over A2A from ${client}`}
    >
      <title>{`Over A2A from ${client}`}</title>
    </Network>
  );
}
