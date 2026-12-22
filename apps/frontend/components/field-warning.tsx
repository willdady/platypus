import type { ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

// why: a span, not a FieldDescription, so it can sit inside a field's description, which is already a <p>
export function FieldWarning({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      role="status"
      className={cn(
        "flex items-start gap-1.5 text-warning-foreground",
        className,
      )}
    >
      <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
      <span>{children}</span>
    </span>
  );
}
