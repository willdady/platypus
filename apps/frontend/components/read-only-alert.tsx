"use client";

import type { ReactNode } from "react";
import { Building } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export function ReadOnlyAlert({
  children,
  className = "mb-6",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <Alert className={className}>
      <Building />
      <AlertTitle>Read-only</AlertTitle>
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}
