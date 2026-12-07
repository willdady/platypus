import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

export function EmptyCard({
  icon,
  title,
  description,
  action,
  wideAction = false,
  className,
}: {
  icon: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  wideAction?: boolean;
  className?: string;
}) {
  return (
    <Empty className={cn("border-2 border-dashed", className)}>
      <EmptyHeader>
        <EmptyMedia variant="icon">{icon}</EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {description && <EmptyDescription>{description}</EmptyDescription>}
      </EmptyHeader>
      {action && (
        <EmptyContent className={wideAction ? "sm:max-w-none" : undefined}>
          <div
            className={cn(
              "flex flex-wrap justify-center gap-2",
              wideAction && "sm:flex-nowrap",
            )}
          >
            {action}
          </div>
        </EmptyContent>
      )}
    </Empty>
  );
}
