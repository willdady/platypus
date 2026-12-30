"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { readErrorReason } from "@/lib/read-error";
import { Button } from "@/components/ui/button";

type ListStateVariant = "empty" | "error";

const TONE: Record<ListStateVariant, string> = {
  empty: "text-muted-foreground",
  error: "text-destructive",
};

const ROLE: Record<ListStateVariant, "status" | "alert"> = {
  empty: "status",
  error: "alert",
};

const FRAME: Record<ListStateVariant, string> = {
  empty: "rounded-lg border-2 border-dashed",
  error: "",
};

export function ListState({
  variant,
  children,
  action,
}: {
  variant: ListStateVariant;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role={ROLE[variant]}
      className={cn(
        "flex flex-col items-center justify-center gap-3 py-8",
        FRAME[variant],
      )}
    >
      <p className={cn("text-sm", TONE[variant])}>{children}</p>
      {action}
    </div>
  );
}

export function ListError({
  error,
  subject,
  onRetry,
}: {
  error: unknown;
  subject: string;
  onRetry?: () => void;
}) {
  const reason = readErrorReason(error);
  return (
    <ListState
      variant="error"
      action={
        onRetry && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onRetry()}
          >
            Retry
          </Button>
        )
      }
    >
      Failed to load {subject}. {reason}
    </ListState>
  );
}
