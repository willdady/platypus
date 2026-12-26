import { cn } from "@/lib/utils";

export function ArtifactCreatedBy({
  name,
  className,
}: {
  name?: string | null;
  className?: string;
}) {
  if (!name) return null;
  return (
    <span
      className={cn(
        "inline-block max-w-full truncate align-bottom text-muted-foreground text-xs",
        className,
      )}
      title={name}
    >
      Created by {name}
    </span>
  );
}
