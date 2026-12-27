"use client";

import type { ReactNode } from "react";
import { Building } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export function ReadOnlyAlert({ children }: { children: ReactNode }) {
  return (
    <Alert className="mb-6">
      <Building />
      <AlertTitle>Read-only</AlertTitle>
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}
